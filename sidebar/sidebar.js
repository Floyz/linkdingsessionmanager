/**
 * Sidebar UI JavaScript for LinkTabs extension
 */

class SidebarManager {
  constructor() {
    this.storage = new StorageManager();
    this.api = new LinkdingAPI();
    this.bundles = [];
    this.sessionStatus = null;
    this.currentTab = null;
    this.expandedBundles = new Set();
    
    this.initializeElements();
    this.bindEvents();
    this.initialize();
    this.setupTabListener();
  }

  setupTabListener() {
    // Listen for tab updates to refresh current tab info
    browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      // Only update if this is the active tab in the current window
      if (this.currentTab && this.currentTab.id === tabId) {
        this.currentTab = tab;
        this.updateCurrentTabInfo();
      }
    });

    // Listen for tab activation to update current tab
    browser.tabs.onActivated.addListener(async (activeInfo) => {
      try {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        if (tabs.length > 0) {
          this.currentTab = tabs[0];
          this.updateCurrentTabInfo();
        }
      } catch (error) {
        console.error('Error updating active tab:', error);
      }
    });

    // Listen for tab changes in all windows
    browser.tabs.onRemoved.addListener((tabId) => {
      if (this.currentTab && this.currentTab.id === tabId) {
        this.currentTab = null;
        this.updateCurrentTabInfo();
      }
    });

    // Listen for bookmark changes from background script
    browser.runtime.onMessage.addListener((message) => {
      if (message.action === 'bookmarkChanged') {
        console.log('Bookmark changed, refreshing sidebar...');
        this.refreshBundles();
      }
    });
  }

  initializeElements() {
    // Main containers
    this.loadingState = document.getElementById('loadingState');
    this.errorState = document.getElementById('errorState');
    this.notConfiguredState = document.getElementById('notConfiguredState');
    this.mainContent = document.getElementById('mainContent');
    
    // Session status
    this.sessionStatus = document.getElementById('sessionStatus');
    this.statusIndicator = document.getElementById('statusIndicator');
    this.statusText = document.getElementById('statusText');
    
    // Buttons
    this.endSessionBtn = document.getElementById('endSessionBtn');
    this.refreshBtn = document.getElementById('refreshBtn');
    this.openOptions = document.getElementById('openOptions');
    this.addToBundleBtn = document.getElementById('addToBundleBtn');
    this.retryBtn = document.getElementById('retryBtn');
    this.activeBundleHint = document.getElementById('activeBundleHint');
    
    // Content
    this.bundlesList = document.getElementById('bundlesList');
    this.errorMessage = document.getElementById('errorMessage');
    this.currentTabUrl = document.getElementById('currentTabUrl');
  }

  bindEvents() {
    this.refreshBtn.addEventListener('click', () => this.loadBundles());
    this.endSessionBtn.addEventListener('click', () => this.endSession());
    this.openOptions.addEventListener('click', () => this.openOptionsPage());
    this.addToBundleBtn.addEventListener('click', () => this.showAddToBundleDialog());
    this.retryBtn.addEventListener('click', () => this.initialize());
  }

  async initialize() {
    try {
      this.showLoading();
      
      // Check if extension is configured
      const isConfigured = await this.storage.isConfigured();
      if (!isConfigured) {
        this.showNotConfigured();
        return;
      }

      // Initialize API
      await this.api.initialize();
      
      // Load current tab info
      await this.loadCurrentTab();
      
      // Load session status and bundles
      await Promise.all([
        this.loadSessionStatus(),
        this.loadBundles()
      ]);
      
      this.showMainContent();
    } catch (error) {
      console.error('Error initializing sidebar:', error);
      this.showError('Failed to initialize: ' + error.message);
    }
  }

  async loadCurrentTab() {
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (tabs.length > 0) {
        this.currentTab = tabs[0];
        this.updateCurrentTabInfo();
      }
    } catch (error) {
      console.error('Error loading current tab:', error);
    }
  }

  updateCurrentTabInfo() {
    if (this.currentTab) {
      this.currentTabUrl.textContent = Utils.truncateText(this.currentTab.url, 50);
      this.addToBundleBtn.disabled = !Utils.isValidTabUrl(this.currentTab.url);
    } else {
      this.currentTabUrl.textContent = 'No active tab';
      this.addToBundleBtn.disabled = true;
    }
  }

  async loadSessionStatus() {
    try {
      const response = await this.sendMessage({ action: 'getSessionStatus' });
      if (response.success) {
        this.updateSessionStatus(response.data);
      }
    } catch (error) {
      console.error('Error loading session status:', error);
    }
  }

  async loadBundles() {
    try {
      this.showLoading();
      
      const response = await this.sendMessage({ action: 'getBundles' });
      if (response.success) {
        this.bundles = response.data;
        await this.loadBundleBookmarks();
        this.renderBundles();
        this.showMainContent();
      } else {
        this.showError(response.error || 'Failed to load bundles');
      }
    } catch (error) {
      console.error('Error loading bundles:', error);
      this.showError('Failed to load bundles: ' + error.message);
    }
  }

  async refreshBundles() {
    // Refresh bundles without showing loading state
    try {
      const response = await this.sendMessage({ action: 'getBundles' });
      if (response.success) {
        this.bundles = response.data;
        await this.loadBundleBookmarks();
        this.renderBundles();
      }
    } catch (error) {
      console.error('Error refreshing bundles:', error);
    }
  }

  async loadBundleBookmarks() {
    for (const bundle of this.bundles) {
      try {
        const response = await this.sendMessage({ 
          action: 'getBookmarksForBundle', 
          bundleId: bundle.id 
        });
        if (response.success) {
          bundle.bookmarks = response.data;
        } else {
          bundle.bookmarks = [];
        }
      } catch (error) {
        console.error(`Error loading bookmarks for bundle ${bundle.id}:`, error);
        bundle.bookmarks = [];
      }
    }
  }

  async startSession(bundleId) {
    try {
      const bundle = this.bundles.find(b => b.id === bundleId);
      if (!bundle) {
        throw new Error('Bundle not found');
      }

      const response = await this.sendMessage({ 
        action: 'startSession', 
        bundleId: bundleId 
      });
      
      if (response.success) {
        this.updateSessionStatus({
          isActive: true,
          bundleId: bundleId,
          bundleName: bundle.name
        });
        
        await Utils.showNotification(
          'LinkTabs',
          `Started session with "${bundle.name}"`
        );
        
        // Refresh bundles to show updated state
        await this.loadBundles();
      } else {
        throw new Error(response.error || 'Failed to start session');
      }
    } catch (error) {
      console.error('Error starting session:', error);
      this.showError('Failed to start session: ' + error.message);
    }
  }

  async endSession() {
    try {
      if (!confirm('Are you sure you want to end the current session? This will close all tracked tabs.')) {
        return;
      }

      const response = await this.sendMessage({ action: 'endSession' });
      
      if (response.success) {
        this.updateSessionStatus({
          isActive: false,
          bundleId: null,
          bundleName: null
        });
        
        await Utils.showNotification(
          'LinkTabs',
          'Session ended'
        );
        
        // Refresh bundles to show updated state
        await this.loadBundles();
      } else {
        throw new Error(response.error || 'Failed to end session');
      }
    } catch (error) {
      console.error('Error ending session:', error);
      this.showError('Failed to end session: ' + error.message);
    }
  }

  async removeBookmark(bookmarkId) {
    try {
      const response = await this.sendMessage({ 
        action: 'removeBookmarkFromBundle', 
        bookmarkId: bookmarkId 
      });
      
      if (response.success) {
        await Utils.showNotification('LinkTabs', 'Bookmark removed');
        await this.loadBundles(); // Refresh to show updated bookmarks
      } else {
        throw new Error(response.error || 'Failed to remove bookmark');
      }
    } catch (error) {
      console.error('Error removing bookmark:', error);
      this.showError('Failed to remove bookmark: ' + error.message);
    }
  }

  updateSessionStatus(status) {
    this.sessionStatus = status;
    
    if (status.isActive) {
      this.statusIndicator.textContent = '🟢';
      this.statusIndicator.className = 'status-indicator active';
      this.statusText.textContent = `Active: ${status.bundleName}`;
      this.endSessionBtn.classList.remove('hidden');
      
      // Show hint that "Add to Bundle" will use active session
      if (this.activeBundleHint) {
        this.activeBundleHint.classList.remove('hidden');
      }
    } else {
      this.statusIndicator.textContent = '⚪';
      this.statusIndicator.className = 'status-indicator inactive';
      this.statusText.textContent = 'No active session';
      this.endSessionBtn.classList.add('hidden');
      
      // Hide hint when no active session
      if (this.activeBundleHint) {
        this.activeBundleHint.classList.add('hidden');
      }
    }
  }

  renderBundles() {
    if (this.bundles.length === 0) {
      this.bundlesList.innerHTML = `
        <div class="empty-state">
          <p>No bundles found</p>
          <small>Create bundles in your Linkding server first</small>
        </div>
      `;
      return;
    }

    this.bundlesList.innerHTML = this.bundles.map(bundle => {
      const isActive = this.sessionStatus?.isActive && this.sessionStatus.bundleId === bundle.id;
      const isDisabled = this.sessionStatus?.isActive && !isActive;
      const isExpanded = this.expandedBundles.has(bundle.id);
      const bookmarkCount = bundle.bookmarks ? bundle.bookmarks.length : 0;
      
      return `
        <div class="bundle-item ${isActive ? 'active' : ''} ${isDisabled ? 'disabled' : ''}">
          <div class="bundle-header" data-bundle-id="${bundle.id}">
            <div class="bundle-info">
              <h3 class="bundle-name">${Utils.truncateText(bundle.name, 25)}</h3>
              <p class="bundle-description">${Utils.truncateText(bundle.search || 'No search terms', 30)}</p>
              <div class="bundle-meta">
                <span class="bookmark-count">${bookmarkCount} bookmarks</span>
                ${bundle.any_tags ? `<span class="bundle-tags">${bundle.any_tags}</span>` : ''}
              </div>
            </div>
            <div class="bundle-actions">
              ${isActive ? 
                '<span class="active-indicator">Active</span>' :
                `<button class="btn btn-primary btn-sm start-session-btn" 
                         data-bundle-id="${bundle.id}" 
                         ${isDisabled ? 'disabled' : ''}>
                   Start Session
                 </button>`
              }
              <button class="btn btn-icon expand-btn" 
                      data-bundle-id="${bundle.id}" 
                      title="${isExpanded ? 'Collapse' : 'Expand'}">
                ${isExpanded ? '▼' : '▶'}
              </button>
            </div>
          </div>
          
          <div class="bundle-bookmarks ${isExpanded ? 'expanded' : 'collapsed'}" 
               data-bundle-id="${bundle.id}">
            ${this.renderBundleBookmarks(bundle)}
          </div>
        </div>
      `;
    }).join('');

    // Bind event listeners
    this.bindBundleEvents();
  }

  renderBundleBookmarks(bundle) {
    if (!bundle.bookmarks || bundle.bookmarks.length === 0) {
      return '<div class="empty-bookmarks">No bookmarks in this bundle</div>';
    }

    return bundle.bookmarks.map(bookmark => `
      <div class="bookmark-item">
        <div class="bookmark-info">
          <h4 class="bookmark-title">${Utils.truncateText(bookmark.title || bookmark.url, 30)}</h4>
          <p class="bookmark-url">${Utils.truncateText(bookmark.url, 40)}</p>
          ${bookmark.description ? `<p class="bookmark-description">${Utils.truncateText(bookmark.description, 50)}</p>` : ''}
        </div>
        <div class="bookmark-actions">
          <button class="btn btn-icon open-bookmark-btn" 
                  data-url="${bookmark.url}" 
                  title="Open bookmark">
            🔗
          </button>
          <button class="btn btn-icon remove-bookmark-btn" 
                  data-bookmark-id="${bookmark.id}" 
                  title="Remove bookmark">
            🗑️
          </button>
        </div>
      </div>
    `).join('');
  }

  bindBundleEvents() {
    // Start session buttons
    this.bundlesList.querySelectorAll('.start-session-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bundleId = parseInt(e.target.dataset.bundleId);
        this.startSession(bundleId);
      });
    });

    // Expand/collapse buttons
    this.bundlesList.querySelectorAll('.expand-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bundleId = parseInt(e.target.dataset.bundleId);
        this.toggleBundleExpansion(bundleId);
      });
    });

    // Open bookmark buttons
    this.bundlesList.querySelectorAll('.open-bookmark-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const url = e.target.dataset.url;
        browser.tabs.create({ url: url });
      });
    });

    // Remove bookmark buttons
    this.bundlesList.querySelectorAll('.remove-bookmark-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bookmarkId = parseInt(e.target.dataset.bookmarkId);
        if (confirm('Are you sure you want to remove this bookmark?')) {
          this.removeBookmark(bookmarkId);
        }
      });
    });
  }

  toggleBundleExpansion(bundleId) {
    if (this.expandedBundles.has(bundleId)) {
      this.expandedBundles.delete(bundleId);
    } else {
      this.expandedBundles.add(bundleId);
    }
    
    // Re-render to update expand/collapse state
    this.renderBundles();
  }

  async showAddToBundleDialog() {
    if (!this.currentTab || !Utils.isValidTabUrl(this.currentTab.url)) {
      alert('Cannot bookmark this type of page');
      return;
    }

    // Check if there's an active session - if yes, use that bundle
    if (this.sessionStatus && this.sessionStatus.isActive) {
      // Use active session bundle automatically
      console.log(`Adding to active session bundle: ${this.sessionStatus.bundleId}`);
      await this.addCurrentTabToBundle(this.sessionStatus.bundleId);
      return;
    }

    // No active session - show bundle selection prompt
    const bundleOptions = this.bundles.map(bundle => 
      `<option value="${bundle.id}">${bundle.name}</option>`
    ).join('');

    const bundleId = prompt(
      `Add current tab to bundle:\n\n${this.bundles.map((b, i) => `${i + 1}. ${b.name}`).join('\n')}\n\nEnter bundle number:`
    );

    if (bundleId && !isNaN(bundleId)) {
      const selectedBundle = this.bundles[parseInt(bundleId) - 1];
      if (selectedBundle) {
        this.addCurrentTabToBundle(selectedBundle.id);
      }
    }
  }

  async addCurrentTabToBundle(bundleId) {
    try {
      const response = await this.sendMessage({ 
        action: 'addCurrentTabToBundle', 
        bundleId: bundleId 
      });
      
      if (response.success) {
        await Utils.showNotification('LinkTabs', 'Tab added to bundle');
        await this.loadBundles(); // Refresh to show updated bookmarks
      } else {
        throw new Error(response.error || 'Failed to add tab to bundle');
      }
    } catch (error) {
      console.error('Error adding tab to bundle:', error);
      this.showError('Failed to add tab to bundle: ' + error.message);
    }
  }

  openOptionsPage() {
    browser.runtime.openOptionsPage();
  }

  sendMessage(message) {
    return new Promise((resolve) => {
      browser.runtime.sendMessage(message, resolve);
    });
  }

  showLoading() {
    this.loadingState.classList.remove('hidden');
    this.errorState.classList.add('hidden');
    this.notConfiguredState.classList.add('hidden');
    this.mainContent.classList.add('hidden');
  }

  showError(message) {
    this.errorMessage.textContent = message;
    this.loadingState.classList.add('hidden');
    this.errorState.classList.remove('hidden');
    this.notConfiguredState.classList.add('hidden');
    this.mainContent.classList.add('hidden');
  }

  showNotConfigured() {
    this.loadingState.classList.add('hidden');
    this.errorState.classList.add('hidden');
    this.notConfiguredState.classList.remove('hidden');
    this.mainContent.classList.add('hidden');
  }

  showMainContent() {
    this.loadingState.classList.add('hidden');
    this.errorState.classList.add('hidden');
    this.notConfiguredState.classList.add('hidden');
    this.mainContent.classList.remove('hidden');
  }
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  new SidebarManager();
});
