/**
 * Background script for LinkTabs extension
 * Manages session state and tab tracking
 */

// Initialize required modules
const storage = new StorageManager();
const api = new LinkdingAPI();

class SessionManager {
  constructor() {
    this.isSessionActive = false;
    this.activeBundleId = null;
    this.activeBundleName = null;
    this.activeWindowId = null;  // Track which window the session is active in
    this.tabMappings = new Map();
    this.pendingTabs = new Set(); // Track tabs waiting for page to load
    this.debouncedTabCreate = Utils.debounce(this.handleTabCreated.bind(this), 500);
    this.debouncedTabRemove = Utils.debounce(this.handleTabRemoved.bind(this), 500);
    
    this.initialize();
  }

  async initialize() {
    try {
      await api.initialize();
      // Clear any previous session state - sessions should not persist across restarts
      await this.clearAllSessionState();
      this.setupTabListeners();
      this.setupMessageHandlers();
      
      console.log('LinkTabs background script initialized - session cleared');
    } catch (error) {
      console.error('Error initializing background script:', error);
    }
  }

  async clearAllSessionState() {
    try {
      // Clear active session
      this.isSessionActive = false;
      this.activeBundleId = null;
      this.activeBundleName = null;
      this.activeWindowId = null;
      this.tabMappings.clear();
      this.pendingTabs.clear();
      
      // Clear from storage
      await storage.clearActiveSession();
      
      console.log('Previous session state cleared');
    } catch (error) {
      console.error('Error clearing session state:', error);
    }
  }

  setupTabListeners() {
    browser.tabs.onCreated.addListener(this.debouncedTabCreate);
    browser.tabs.onRemoved.addListener(this.debouncedTabRemove);
    // Don't debounce onUpdated - we need to check changeInfo and tab objects directly
    browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      this.handleTabUpdated(tabId, changeInfo, tab);
    });
    
    // Listen for extension startup to clear any stale sessions
    browser.runtime.onStartup.addListener(() => {
      console.log('Extension startup detected - clearing session state');
      this.clearAllSessionState();
    });
  }

  setupMessageHandlers() {
    browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
      this.handleMessage(message, sender, sendResponse);
      return true; // Keep message channel open for async response
    });
  }

  async handleMessage(message, sender, sendResponse) {
    try {
      switch (message.action) {
        case 'getBundles':
          const bundles = await api.getBundles();
          sendResponse({ success: true, data: bundles });
          break;

        case 'getBookmarksForBundle':
          const bookmarks = await api.getBookmarksForBundle(message.bundleId);
          sendResponse({ success: true, data: bookmarks });
          break;

        case 'startSession':
          const result = await this.startSession(message.bundleId);
          sendResponse(result);
          break;

        case 'endSession':
          const endResult = await this.endSession();
          sendResponse(endResult);
          break;

        case 'getSessionStatus':
          console.log('getSessionStatus called - isActive:', this.isSessionActive, 'bundleId:', this.activeBundleId, 'bundleName:', this.activeBundleName, 'windowId:', this.activeWindowId);
          
          // Check if current window matches the session window
          let isActiveInThisWindow = false;
          if (this.isSessionActive) {
            try {
              const currentWindow = await browser.windows.getCurrent();
              isActiveInThisWindow = (currentWindow.id === this.activeWindowId);
            } catch (error) {
              console.error('Error getting current window:', error);
            }
          }
          
          sendResponse({
            success: true,
            data: {
              isActive: this.isSessionActive && isActiveInThisWindow,
              bundleId: this.activeBundleId,
              bundleName: this.activeBundleName,
              windowId: this.activeWindowId
            }
          });
          break;

        case 'addCurrentTabToBundle':
          const addResult = await this.addCurrentTabToBundle(message.bundleId);
          sendResponse(addResult);
          break;

        case 'removeBookmarkFromBundle':
          const removeResult = await this.removeBookmarkFromBundle(message.bookmarkId);
          sendResponse(removeResult);
          break;

        default:
          sendResponse({ success: false, error: 'Unknown action' });
      }
    } catch (error) {
      console.error('Error handling message:', error);
      sendResponse({ success: false, error: error.message });
    }
  }

  async startSession(bundleId) {
    try {
      if (!api.isConfigured()) {
        return { success: false, error: 'API not configured. Please set up your Linkding server in options.' };
      }

      // Get bundle info
      const bundles = await api.getBundles();
      const bundle = bundles.find(b => b.id === bundleId);
      if (!bundle) {
        return { success: false, error: 'Bundle not found' };
      }

      // Get current window ID for session scope
      const currentWindow = await browser.windows.getCurrent();
      this.activeWindowId = currentWindow.id;

      // Get bookmarks for this bundle
      const bookmarks = await api.getBookmarksForBundle(bundleId);
      
      // Open all bookmarks in new tabs in the current window
      const openedTabs = [];
      for (const bookmark of bookmarks) {
        try {
          const tab = await browser.tabs.create({
            url: bookmark.url,
            active: false,
            windowId: this.activeWindowId
          });
          
          // Store mapping (DO NOT update bookmarks on session start)
          // We only map tabs to existing bookmarks, not create/update them
          this.tabMappings.set(tab.id, bookmark.id);
          await storage.setTabMapping(tab.id, bookmark.id);
          openedTabs.push(tab);
        } catch (error) {
          console.warn(`Failed to open bookmark ${bookmark.url}:`, error);
        }
      }

      // Note: We don't call trackExistingTabs anymore to avoid unnecessary bookmark updates

      // Set session state
      this.isSessionActive = true;
      this.activeBundleId = bundleId;
      this.activeBundleName = bundle.name;

      console.log(`SESSION STATUS UPDATED - isActive: ${this.isSessionActive}, bundleId: ${this.activeBundleId}, bundleName: ${this.activeBundleName}, windowId: ${this.activeWindowId}`);
      console.log(`Session started: Bundle ${bundleId} (${bundle.name}), ${openedTabs.length} tabs opened`);

      await storage.setActiveSession({
        bundleId: bundleId,
        bundleName: bundle.name,
        windowId: this.activeWindowId,
        startTime: Date.now()
      });

      await Utils.showNotification(
        'LinkTabs',
        `Started session with "${bundle.name}" - ${openedTabs.length} tabs opened`
      );

      return {
        success: true,
        data: {
          bundle: bundle,
          openedTabs: openedTabs.length,
          totalBookmarks: bookmarks.length
        }
      };
    } catch (error) {
      console.error('Error starting session:', error);
      return { success: false, error: error.message };
    }
  }

  async endSession() {
    try {
      if (!this.isSessionActive) {
        return { success: false, error: 'No active session' };
      }

      // Close all tracked tabs in the session window
      const tabsToClose = Array.from(this.tabMappings.keys());
      
      // Get all tabs in the session window to ensure we only close tracked tabs
      const windowTabs = await browser.tabs.query({ windowId: this.activeWindowId });
      const trackedTabs = windowTabs.filter(tab => this.tabMappings.has(tab.id));
      
      for (const tab of trackedTabs) {
        try {
          await browser.tabs.remove(tab.id);
        } catch (error) {
          console.warn(`Failed to close tab ${tab.id}:`, error);
        }
      }

      // Clear session state
      this.isSessionActive = false;
      this.activeBundleId = null;
      this.activeBundleName = null;
      this.activeWindowId = null;
      this.tabMappings.clear();

      await storage.clearActiveSession();

      await Utils.showNotification(
        'LinkTabs',
        `Ended session - ${trackedTabs.length} tabs closed`
      );

      return { success: true, data: { closedTabs: trackedTabs.length } };
    } catch (error) {
      console.error('Error ending session:', error);
      return { success: false, error: error.message };
    }
  }

  async handleTabCreated(tab) {
    console.log(`Tab created: ${tab.url} in window ${tab.windowId}, Session active: ${this.isSessionActive}, Valid URL: ${Utils.isValidTabUrl(tab.url)}`);
    
    // Only track tabs in the active session window
    if (!this.isSessionActive || tab.windowId !== this.activeWindowId) {
      if (tab.windowId !== this.activeWindowId) {
        console.log(`Skipping tab - different window (${tab.windowId} vs ${this.activeWindowId})`);
      } else {
        console.log('Skipping tab - no active session');
      }
      return;
    }
    
    // If URL is invalid (like about:newtab), just mark as pending
    // handleTabUpdated will process it when it gets a real URL
    if (!Utils.isValidTabUrl(tab.url)) {
      this.pendingTabs.add(tab.id);
      console.log(`Tab ${tab.id} has invalid URL for now, marking as pending`);
      return;
    }

    try {
      // Check if this tab is already tracked
      if (this.tabMappings.has(tab.id)) {
        console.log(`Tab ${tab.id} already tracked`);
        return;
      }

      console.log(`Tracking tab ${tab.id} - will create bookmark when page finishes loading`);
      
      // Mark as pending so handleTabUpdated knows to process it
      this.pendingTabs.add(tab.id);
      console.log(`Tab ${tab.id} pending bookmark creation (waiting for page to load)`);
    } catch (error) {
      console.error('Error adding tab to bundle:', error);
    }
  }

  async handleTabRemoved(tabId) {
    if (!this.isSessionActive) {
      return;
    }

    try {
      const bookmarkId = this.tabMappings.get(tabId);
      if (bookmarkId) {
        // Remove bookmark from Linkding
        await api.deleteBookmark(bookmarkId);
        
        // Remove mapping
        this.tabMappings.delete(tabId);
        await storage.removeTabMapping(tabId);

        console.log(`Removed tab from bundle: ${tabId}`);
        
        // Notify UI components to refresh
        this.broadcastRefreshEvent();
      }
    } catch (error) {
      console.error('Error removing tab from bundle:', error);
    }
  }

  async handleTabUpdated(tabId, changeInfo, tab) {
    // Process: URL changes OR status changes to 'complete' for pending tabs
    // This handles both navigation and initial page loads
    if (!tab) {
      return;
    }
    
    // Only handle URL changes OR if this is a pending tab that just finished loading
    const isURLChange = changeInfo.url;
    const isPendingTab = this.pendingTabs.has(tabId);
    const isStatusChangeToComplete = changeInfo.status === 'complete';
    
    if (!isURLChange && !(isPendingTab && isStatusChangeToComplete)) {
      return;
    }
    
    // Wait for page to finish loading before proceeding
    // Skip if page is still loading (to get correct titles and prevent duplicate updates)
    if (tab.status === 'loading') {
      console.log(`Tab ${tabId} still loading, will update when complete`);
      return;
    }

    // Only handle during active sessions and in the active session window
    if (!this.isSessionActive || tab.windowId !== this.activeWindowId || !Utils.isValidTabUrl(tab.url)) {
      return;
    }

    console.log(`Tab ${tabId} updated - URL: ${tab.url}, Status: ${tab.status}, Change: ${isURLChange ? 'URL' : 'Status'}`);

    try {
      const existingBookmarkId = this.tabMappings.get(tabId);
      
      if (existingBookmarkId) {
        // Tab is already tracked - update the existing bookmark WITHOUT changing tags
        console.log(`Updating existing bookmark ${existingBookmarkId} for tab ${tabId}`);
        
        // Only update URL and title - preserve existing tags and other metadata
        // This ensures manually added tags are not overwritten
        const bookmarkData = {
          url: tab.url,
          title: tab.title || Utils.extractTitleFromUrl(tab.url)
        };
        
        await api.updateBookmark(existingBookmarkId, bookmarkData);
        console.log(`Successfully updated bookmark for tab ${tabId} (tags preserved)`);
        
      } else {
        // Check if this is a pending tab waiting to be created
        const isPending = this.pendingTabs.has(tabId);
        
        if (isPending) {
          console.log(`Tab ${tabId} is pending - creating bookmark now that page is loaded`);
          this.pendingTabs.delete(tabId);
        }
        
        // Tab is not tracked yet - check if URL already exists as bookmark before creating
        console.log(`Tab ${tabId} not tracked, checking if URL already bookmarked...`);
        
        try {
          const checkResult = await api.checkBookmark(tab.url);
          
          if (checkResult.bookmark) {
            // URL already exists as bookmark - reuse it and track the tab
            console.log(`URL already bookmarked (ID: ${checkResult.bookmark.id}), reusing it`);
            this.tabMappings.set(tabId, checkResult.bookmark.id);
            await storage.setTabMapping(tabId, checkResult.bookmark.id);
            console.log(`Tracked existing bookmark for tab ${tabId}`);
            return;
          }
        } catch (error) {
          console.warn(`Could not check if URL is bookmarked:`, error);
        }
        
        // URL doesn't exist as bookmark - create new bookmark with bundle tags
        console.log(`Creating new bookmark for tab ${tabId} in bundle ${this.activeBundleId}`);
        
        // At this point, tab.status is 'complete', so title should be ready
        // Page has finished loading, we have the correct title
        const bookmark = await api.createBookmarkForTab(tab, this.activeBundleId);
        
        // Store mapping
        this.tabMappings.set(tabId, bookmark.id);
        await storage.setTabMapping(tabId, bookmark.id);
        
        console.log(`Successfully created bookmark for tab ${tabId}: ${tab.url}`);
        
        // Notify UI components to refresh
        this.broadcastRefreshEvent();
      }
      
    } catch (error) {
      console.error(`Error handling tab update for tab ${tabId}:`, error);
    }
  }

  broadcastRefreshEvent() {
    // Send a message to all listening UI components (popup, sidebar)
    try {
      browser.runtime.sendMessage({ action: 'bookmarkChanged' });
    } catch (error) {
      // No listeners available (ignore)
    }
  }

  async trackExistingTabs(bundleId, windowId) {
    try {
      console.log(`Checking existing tabs for bundle tracking in window ${windowId}...`);
      
      // Get tabs only in the specified window
      const windowTabs = await browser.tabs.query({ windowId: windowId });
      
      for (const tab of windowTabs) {
        // Skip if tab is already tracked or invalid URL
        if (this.tabMappings.has(tab.id) || !Utils.isValidTabUrl(tab.url)) {
          continue;
        }
        
        // Check if this tab URL matches any existing bookmarks in the bundle
        try {
          const checkResult = await api.checkBookmark(tab.url);
          if (checkResult.bookmark) {
            // This URL is already bookmarked - check if it's in our bundle
            const bundleBookmarks = await api.getBookmarksForBundle(bundleId);
            const isInBundle = bundleBookmarks.some(b => b.url === tab.url);
            
            if (isInBundle) {
              // Track this existing tab
              this.tabMappings.set(tab.id, checkResult.bookmark.id);
              await storage.setTabMapping(tab.id, checkResult.bookmark.id);
              console.log(`Tracked existing tab ${tab.id} for URL: ${tab.url}`);
            }
          }
        } catch (error) {
          console.warn(`Error checking bookmark for tab ${tab.id}:`, error);
        }
      }
      
      console.log(`Tracked ${this.tabMappings.size} tabs total`);
    } catch (error) {
      console.error('Error tracking existing tabs:', error);
    }
  }

  async addCurrentTabToBundle(bundleId) {
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (tabs.length === 0) {
        return { success: false, error: 'No active tab found' };
      }

      const tab = tabs[0];
      if (!Utils.isValidTabUrl(tab.url)) {
        return { success: false, error: 'Cannot bookmark this type of page' };
      }

      const bookmark = await api.createBookmarkForTab(tab, bundleId);
      
      return { success: true, data: bookmark };
    } catch (error) {
      console.error('Error adding current tab to bundle:', error);
      return { success: false, error: error.message };
    }
  }

  async removeBookmarkFromBundle(bookmarkId) {
    try {
      await api.deleteBookmark(bookmarkId);
      return { success: true };
    } catch (error) {
      console.error('Error removing bookmark:', error);
      return { success: false, error: error.message };
    }
  }
}

// Initialize session manager
const sessionManager = new SessionManager();
