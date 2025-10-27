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
    this.activeWindowId = null;  // Track which window the session is active in (legacy single session)
    this.activeSessions = new Map();  // Map of windowId -> {bundleId, bundleName, tabMappings}
    this.tabMappings = new Map();
    this.pendingTabs = new Set(); // Track tabs waiting for page to load
    this.urlChangeTabs = new Set(); // Track tabs with URL changes waiting for complete
    this.isEndingSession = false; // Flag to prevent bookmark deletion during session end
    this.endingSessionWindows = new Set(); // Track which windows are ending their sessions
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
      // Clear active session (legacy)
      this.isSessionActive = false;
      this.activeBundleId = null;
      this.activeBundleName = null;
      this.activeWindowId = null;
      this.tabMappings.clear();
      this.activeSessions.clear();
      this.pendingTabs.clear();
      this.urlChangeTabs.clear();
      this.endingSessionWindows.clear();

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
    
    // Listen for window removal to clean up sessions
    browser.windows.onRemoved.addListener((windowId) => {
      console.log(`Window ${windowId} closed, checking for active session...`);
      if (this.activeSessions.has(windowId)) {
        console.log(`Found active session for window ${windowId}, cleaning up...`);
        this.activeSessions.delete(windowId);
        
        // Update legacy single-session state
        if (this.activeSessions.size === 0) {
          this.isSessionActive = false;
          this.activeBundleId = null;
          this.activeBundleName = null;
          this.activeWindowId = null;
        }
      }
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
          try {
            console.log('Loading bundles from API...');
            const bundles = await api.getBundles();
            console.log('Bundles loaded successfully:', bundles.length, 'bundles');
            sendResponse({ success: true, data: bundles });
          } catch (error) {
            console.error('Error loading bundles:', error);
            sendResponse({ success: false, error: error.message, data: [] });
          }
          break;

        case 'getBookmarksForBundle':
          const bookmarks = await api.getBookmarksForBundle(message.bundleId);
          sendResponse({ success: true, data: bookmarks });
          break;

        case 'getAllBookmarks':
          try {
            const allBookmarks = await api.getAllBookmarks();
            sendResponse({ success: true, data: allBookmarks });
          } catch (error) {
            console.error('Error loading all bookmarks:', error);
            sendResponse({ success: false, error: error.message, data: [] });
          }
          break;

        case 'startSession':
          const result = await this.startSession(message.bundleId);
          sendResponse(result);
          break;

        case 'quickStartSession':
          const quickResult = await this.createQuickStartSession(message.bundleName, message.tag, message.tabs);
          sendResponse(quickResult);
          break;

        case 'endSession':
          const endResult = await this.endSession(message.windowId);
          sendResponse(endResult);
          break;

        case 'getSessionStatus':
          let isActiveInThisWindow = false;
          let bundleId = null;
          let bundleName = null;
          
          if (message.windowId && this.activeSessions.has(message.windowId)) {
            // Check if there's a session for this window
            const session = this.activeSessions.get(message.windowId);
            isActiveInThisWindow = true;
            bundleId = session.bundleId;
            bundleName = session.bundleName;
          }
          
          const sessionResult = {
            success: true,
            data: {
              isActive: isActiveInThisWindow,
              bundleId: bundleId,
              bundleName: bundleName,
              windowId: message.windowId
            }
          };
          
          sendResponse(sessionResult);
          break;

        case 'addCurrentTabToBundle':
          const addResult = await this.addCurrentTabToBundle(message.bundleId);
          sendResponse(addResult);
          break;

        case 'removeBookmarkFromBundle':
          const removeResult = await this.removeBookmarkFromBundle(message.bookmarkId);
          sendResponse(removeResult);
          break;

        case 'updateBundle':
          try {
            await api.updateBundle(message.bundleId, message.bundleData);
            sendResponse({ success: true });
          } catch (error) {
            console.error('Error updating bundle:', error);
            sendResponse({ success: false, error: error.message });
          }
          break;

        case 'updateBookmark':
          try {
            await api.updateBookmark(message.bookmarkId, message.bookmarkData);
            sendResponse({ success: true });
          } catch (error) {
            console.error('Error updating bookmark:', error);
            sendResponse({ success: false, error: error.message });
          }
          break;

        case 'deleteBookmark':
          try {
            await api.deleteBookmark(message.bookmarkId);
            sendResponse({ success: true });
          } catch (error) {
            console.error('Error deleting bookmark:', error);
            sendResponse({ success: false, error: error.message });
          }
          break;

        case 'preferencesUpdated':
          // Notify all UI components to refresh
          this.broadcastRefreshEvent();
          sendResponse({ success: true });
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

      // Get current window and check if it has existing tabs
      const currentWindow = await browser.windows.getCurrent();
      const existingTabs = await browser.tabs.query({ windowId: currentWindow.id });
      
      // Filter out internal/extension pages to check for meaningful tabs
      const validExistingTabs = existingTabs.filter(tab => 
        tab.url && 
        !tab.url.startsWith('about:') && 
        !tab.url.startsWith('moz-extension:') &&
        !tab.url.startsWith('chrome-extension:') &&
        !tab.url.startsWith('chrome:')
      );
      
      let targetWindowId;
      let firstTabIdToClose = null;
      
      // If there are existing tabs, create a new window for the session
      if (validExistingTabs.length > 0) {
        console.log(`Window has ${validExistingTabs.length} existing tabs, creating new window for session`);
        
        // Create a new window for the session (without immediately opening a tab)
        // We'll open the tabs in it and then remove any blank tab
        const newWindow = await browser.windows.create({
          type: 'normal',
          focused: true,
          state: currentWindow.state || 'maximized' // Preserve window state
        });
        
        targetWindowId = newWindow.id;
        this.activeWindowId = newWindow.id; // Set immediately so session window tracking works
        
        console.log(`Setting activeWindowId to new window: ${newWindow.id}`);
        
        // Get tabs in the new window - there should be one blank tab
        const newWindowTabs = await browser.tabs.query({ windowId: newWindow.id });
        if (newWindowTabs.length > 0) {
          firstTabIdToClose = newWindowTabs[0].id;
        }
      } else {
        // Use current window if it's empty or only has internal tabs
        targetWindowId = currentWindow.id;
        this.activeWindowId = currentWindow.id; // Set immediately so session window tracking works
        console.log(`Setting activeWindowId to current window: ${currentWindow.id}`);
      }

      // Get bookmarks for this bundle
      let bookmarks = await api.getBookmarksForBundle(bundleId);
      
      // Sort bookmarks according to user preferences
      const preferences = await storage.getPreferences();
      bookmarks = this.sortBookmarks(bookmarks, preferences);
      
      // Open all bookmarks in new tabs in the session window
      const openedTabs = [];
      for (const bookmark of bookmarks) {
        try {
          const tab = await browser.tabs.create({
            url: bookmark.url,
            active: false,
            windowId: targetWindowId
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
      
      // Close the initial blank tab if it exists
      if (firstTabIdToClose) {
        try {
          await browser.tabs.remove(firstTabIdToClose);
          console.log(`Closed initial blank tab ${firstTabIdToClose}`);
        } catch (error) {
          console.warn(`Failed to close initial tab:`, error);
        }
      }
      
      // We cannot directly open the sidebar from background script
      // The user will need to open it manually, or we could send a message
      console.log('New window created with session. Please open the sidebar manually if needed.');

      // Note: We don't call trackExistingTabs anymore to avoid unnecessary bookmark updates

      // Set session state for this window
      const windowTabMappings = new Map();
      for (const tab of openedTabs) {
        const bookmark = bookmarks.find(b => b.url === tab.url);
        if (bookmark) {
          windowTabMappings.set(tab.id, bookmark.id);
        }
      }
      
      this.activeSessions.set(targetWindowId, {
        bundleId: bundleId,
        bundleName: bundle.name,
        tabMappings: windowTabMappings
      });
      
      // Also set legacy single-session state for backwards compatibility
      this.isSessionActive = true;
      this.activeBundleId = bundleId;
      this.activeBundleName = bundle.name;

      console.log(`SESSION STATUS UPDATED - Window: ${targetWindowId}, bundleId: ${bundleId}, bundleName: ${bundle.name}, totalSessions: ${this.activeSessions.size}`);
      console.log(`Session started: Bundle ${bundleId} (${bundle.name}), ${openedTabs.length} tabs opened`);

      await storage.setActiveSession({
        bundleId: bundleId,
        bundleName: bundle.name,
        windowId: this.activeWindowId,
        startTime: Date.now()
      });
      
      // Broadcast session status change to all sidebars
      this.broadcastSessionStatusChange();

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

  async endSession(windowId) {
    try {
      if (!windowId || !this.activeSessions.has(windowId)) {
        return { success: false, error: 'No active session in this window' };
      }

      const session = this.activeSessions.get(windowId);
      
      // Set flag to prevent bookmark deletion during tab closing
      this.isEndingSession = true;
      this.endingSessionWindows.add(windowId);

      // Close all tracked tabs in the session window
      let windowTabs;
      try {
        windowTabs = await browser.tabs.query({ windowId: windowId });
      } catch (error) {
        console.warn(`Window ${windowId} already closed or not found:`, error);
        windowTabs = [];
      }
      
      const trackedTabs = windowTabs.filter(tab => session.tabMappings.has(tab.id));
      
      // If no tracked tabs, try closing ALL tabs in the window
      const tabsToClose = trackedTabs.length > 0 ? trackedTabs : windowTabs;
      
      for (const tab of tabsToClose) {
        try {
          await browser.tabs.remove(tab.id);
        } catch (error) {
          console.warn(`Failed to close tab ${tab.id}:`, error);
        }
      }

      // Wait a brief moment for tab close events to fire
      await new Promise(resolve => setTimeout(resolve, 100));

      // Clear session state for this window
      this.activeSessions.delete(windowId);
      
      // Update legacy single-session state
      if (this.activeSessions.size === 0) {
        this.isSessionActive = false;
        this.activeBundleId = null;
        this.activeBundleName = null;
        this.activeWindowId = null;
      } else {
        // Set to the first remaining session
        const firstSession = Array.from(this.activeSessions.values())[0];
        this.isSessionActive = true;
        this.activeBundleId = firstSession.bundleId;
        this.activeBundleName = firstSession.bundleName;
        // activeWindowId stays as the first created session
      }
      
      // Clear the flag
      this.isEndingSession = false;
      this.endingSessionWindows.delete(windowId);

      await storage.clearActiveSession();
      
      // Broadcast session status change to all sidebars
      await this.broadcastSessionStatusChange();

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

  async createQuickStartSession(bundleName, tag, tabs) {
    try {
      // Create bundle
      const bundle = await api.createBundle({ name: bundleName, tag: tag });
      
      // Add bookmarks for each tab
      for (const tab of tabs) {
        await api.createBookmarkForTab(tab.url, tab.title, bundle);
      }
      
      // Small delay to let Linkding process the bookmarks
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Reload bundles to get the new one
      const bundles = await api.getBundles();
      const reloadedBundle = bundles.find(b => b.id === bundle.id);
      
      if (!reloadedBundle) {
        throw new Error('Bundle created but not found after reload');
      }
      
      // Start session with the bundle
      await this.startSession(reloadedBundle.id);
      
      return { success: true, data: { bundle: reloadedBundle } };
    } catch (error) {
      console.error('Error creating quick start session:', error);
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

    // Find which session contains this tab
    let session = null;
    let windowId = null;
    for (const [wId, s] of this.activeSessions.entries()) {
      if (s.tabMappings.has(tabId)) {
        session = s;
        windowId = wId;
        break;
      }
    }

    if (!session) {
      console.log(`Tab ${tabId} not found in any session`);
      return;
    }

    // Don't delete bookmarks if we're in the process of ending the session for this window
    if (this.endingSessionWindows.has(windowId)) {
      console.log(`Tab ${tabId} removed during session end for window ${windowId} - skipping bookmark deletion`);
      session.tabMappings.delete(tabId);
      await storage.removeTabMapping(tabId);
      return;
    }

    try {
      const bookmarkId = session.tabMappings.get(tabId);
      if (bookmarkId) {
        // Check if the tab was removed because the window was closed
        const windows = await browser.windows.getAll();
        const windowStillExists = windows.some(w => w.id === windowId);
        
        if (!windowStillExists) {
          console.log(`Window ${windowId} closed, skipping bookmark deletion for tab ${tabId}`);
          session.tabMappings.delete(tabId);
          await storage.removeTabMapping(tabId);
          // Clean up the session
          this.activeSessions.delete(windowId);
          return;
        }
        
        // Remove bookmark from Linkding only if window is still open
        await api.deleteBookmark(bookmarkId);
        
        // Remove mapping
        session.tabMappings.delete(tabId);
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
    console.log(`Tab ${tabId} update - URL changed: ${changeInfo.url}, Status: ${changeInfo.status}, Current status: ${tab?.status}`);
    
    if (!tab) {
      return;
    }
    
    // If URL changed and page is loading, mark it for processing when complete
    if (changeInfo.url && tab.status === 'loading') {
      const existingBookmarkId = this.tabMappings.get(tabId);
      if (existingBookmarkId && this.isSessionActive && tab.windowId === this.activeWindowId) {
        this.urlChangeTabs.add(tabId);
        console.log(`Tab ${tabId} URL changed to ${tab.url}, waiting for page to complete`);
      }
      return;
    }
    
    // Process when page completes (for pending tabs or tabs with URL changes)
    const isPendingTab = this.pendingTabs.has(tabId);
    const isUrlChangedTab = this.urlChangeTabs.has(tabId);
    const isComplete = tab.status === 'complete';
    
    if (!isComplete) {
      return;
    }
    
    // Only process if: URL changed (tab marked as urlChange) OR pending tab OR URL change event
    const isURLChange = changeInfo.url;
    const shouldProcess = isUrlChangedTab || isPendingTab || isURLChange;
    
    if (!shouldProcess) {
      return;
    }
    
    // Only handle during active sessions and in the active session window
    if (!this.isSessionActive || tab.windowId !== this.activeWindowId || !Utils.isValidTabUrl(tab.url)) {
      return;
    }

    console.log(`Tab ${tabId} - Processing: URL=${tab.url}, isUrlChangedTab=${isUrlChangedTab}, isPending=${isPendingTab}`);

    try {
      const existingBookmarkId = this.tabMappings.get(tabId);
      console.log(`Tab ${tabId} mapping: bookmarkId=${existingBookmarkId}, hasMapping=${!!existingBookmarkId}`);
      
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
        
        // Clear URL change tracking for this tab
        this.urlChangeTabs.delete(tabId);
        
        // Notify UI components to refresh
        this.broadcastRefreshEvent();
        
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

  async broadcastSessionStatusChange() {
    // Use storage change event to notify all windows
    try {
      // Trigger a storage update to notify all listeners
      await browser.storage.local.set({
        'sessionStatusUpdateTrigger': Date.now()
      });
    } catch (error) {
      console.error('Error broadcasting session status change:', error);
    }
  }

  sortBookmarks(bookmarks, preferences) {
    const sortBy = preferences.bookmarkSortBy || 'dateAdded';
    const sortOrder = preferences.bookmarkSortOrder || 'desc';
    const ascending = sortOrder === 'asc';
    
    bookmarks.sort((a, b) => {
      let comparison = 0;
      
      switch (sortBy) {
        case 'title':
          comparison = (a.title || a.url || '').localeCompare(b.title || b.url || '');
          break;
        case 'lastModified':
          comparison = (a.date_modified || a.date_added || a.date_created || '').localeCompare(
            b.date_modified || b.date_added || b.date_created || ''
          );
          break;
        case 'dateAdded':
        default:
          comparison = (a.date_added || a.date_created || '').localeCompare(
            b.date_added || b.date_created || ''
          );
          break;
      }
      
      return ascending ? comparison : -comparison;
    });
    
    return bookmarks;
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
