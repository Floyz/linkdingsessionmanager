/**
 * Sidebar UI JavaScript for LinkTabs extension
 */

class SidebarManager {
  constructor() {
    this.storage = new StorageManager();
    this.api = new LinkdingAPI();
    this.bundles = [];
    this.allBookmarks = [];
    this.sessionStatus = null;
    this.currentTab = null;
    this.expandedBundles = new Set();
    this.currentMode = 'bundles'; // 'bundles' or 'all-bookmarks'
    this.preferences = {
      bundleSortBy: 'name',
      bundleSortOrder: 'asc',
      bookmarkSortBy: 'dateAdded',
      bookmarkSortOrder: 'desc'
    };
    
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
      } else if (message.action === 'preferencesUpdated') {
        console.log('Preferences updated, reloading preferences and refreshing...');
        this.handlePreferencesUpdate();
      } else if (message.action === 'sessionStatusChanged') {
        this.loadSessionStatus();
      }
    });
    
    // Listen for storage changes to detect session status changes across all windows
    browser.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.sessionStatusUpdateTrigger) {
        this.loadSessionStatus();
      }
    });
    
    // Listen for window focus changes to refresh session status
    browser.windows.onFocusChanged.addListener(async (windowId) => {
      try {
        const currentWindow = await browser.windows.getCurrent();
        if (currentWindow.id === windowId) {
          await this.loadSessionStatus();
        }
      } catch (error) {
        console.error('Error handling window focus:', error);
      }
    });
    
    // Listen for tab changes to update quick start button
    browser.tabs.onCreated.addListener(async () => {
      console.log('Tab created event received');
      if (!this.sessionStatus?.isActive) {
        console.log('No active session, updating quick start button');
        await this.updateQuickStartButton();
      }
    });
    
    browser.tabs.onRemoved.addListener(async () => {
      console.log('Tab removed event received');
      if (!this.sessionStatus?.isActive) {
        console.log('No active session, updating quick start button');
        await this.updateQuickStartButton();
      }
    });
    
    // Listen for tab URL changes to update when a tab gets a valid URL
    browser.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
      // Only update when URL changes and becomes valid
      if (changeInfo.url && !this.sessionStatus?.isActive) {
        const isValidUrl = tab.url && 
          !tab.url.startsWith('about:') && 
          !tab.url.startsWith('moz-extension:') &&
          !tab.url.startsWith('chrome-extension:');
        
        if (isValidUrl) {
          console.log('Tab URL updated to valid URL, updating quick start button');
          await this.updateQuickStartButton();
        }
      }
    });
  }

  initializeElements() {
    // Main containers
    this.loadingState = document.getElementById('loadingState');
    this.errorState = document.getElementById('errorState');
    this.notConfiguredState = document.getElementById('notConfiguredState');
    this.mainContent = document.getElementById('mainContent');
    
    // Session status (old elements - for header)
    this.sessionStatus = document.getElementById('sessionStatus');
    this.statusIndicator = document.getElementById('statusIndicator');
    this.statusText = document.getElementById('statusText');
    
    // Session status (new elements - for session controls section)
    this.sessionStatusDisplay = document.getElementById('sessionStatusDisplay');
    this.sessionStatusIcon = document.getElementById('sessionStatusIcon');
    this.sessionStatusText = document.getElementById('sessionStatusText');
    
    // Buttons
    this.endSessionBtn = document.getElementById('endSessionBtn');
    this.quickStartBtn = document.getElementById('quickStartBtn');
    this.refreshBtn = document.getElementById('refreshBtn');
    this.refreshAllBtn = document.getElementById('refreshAllBtn');
    this.openOptions = document.getElementById('openOptions');
    this.openSettingsBtn = document.getElementById('openSettings');
    this.addToBundleBtn = document.getElementById('addToBundleBtn');
    this.retryBtn = document.getElementById('retryBtn');
    this.activeBundleHint = document.getElementById('activeBundleHint');
    
    // Mode switcher
    this.modeBundlesBtn = document.getElementById('modeBundles');
    this.modeAllBookmarksBtn = document.getElementById('modeAllBookmarks');
    
    // Mode content
    this.bundlesMode = document.getElementById('bundlesMode');
    this.allBookmarksMode = document.getElementById('allBookmarksMode');
    
    // Content
    this.bundlesList = document.getElementById('bundlesList');
    this.allBookmarksList = document.getElementById('allBookmarksList');
    this.errorMessage = document.getElementById('errorMessage');
    this.currentTabUrl = document.getElementById('currentTabUrl');
    this.searchInput = document.getElementById('searchInput');
    this.searchAllInput = document.getElementById('searchAllInput');
  }

  bindEvents() {
    this.refreshBtn.addEventListener('click', () => this.loadBundles());
    this.refreshAllBtn.addEventListener('click', () => this.loadAllBookmarks());
    this.endSessionBtn.addEventListener('click', () => this.endSession());
    this.quickStartBtn.addEventListener('click', () => this.showQuickStartDialog());
    this.openOptions.addEventListener('click', () => this.openOptionsPage());
    this.openSettingsBtn.addEventListener('click', () => this.openOptionsPage());
    this.addToBundleBtn.addEventListener('click', () => this.showAddToBundleDialog());
    this.retryBtn.addEventListener('click', () => this.initialize());
    this.searchInput.addEventListener('input', () => this.handleSearch());
    this.searchAllInput.addEventListener('input', () => this.handleSearchAll());
    
    // Mode switcher
    this.modeBundlesBtn.addEventListener('click', () => this.switchMode('bundles'));
    this.modeAllBookmarksBtn.addEventListener('click', () => this.switchMode('all-bookmarks'));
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

      // Load preferences
      this.preferences = await this.storage.getPreferences();

      // Initialize API
      await this.api.initialize();
      
      // Load current tab info
      await this.loadCurrentTab();
      
      // Load session status and bundles
      await Promise.all([
        this.loadSessionStatus(),
        this.loadBundles()
      ]);
      
      // Update quick start button based on session status
      this.updateQuickStartButton();
      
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
    
    // Highlight the current active tab in bundle bookmarks
    this.highlightActiveTab();
  }

  async loadSessionStatus() {
    try {
      // Get the current window ID to pass to the background script
      const currentWindow = await browser.windows.getCurrent();
      const response = await this.sendMessage({ 
        action: 'getSessionStatus',
        windowId: currentWindow.id 
      });
      console.log('Sidebar received session status response:', response);
      if (response.success) {
        this.updateSessionStatus(response.data);
      }
    } catch (error) {
      console.error('Error loading session status:', error);
    }
  }

  switchMode(mode) {
    this.currentMode = mode;
    
    // Update button states
    this.modeBundlesBtn.classList.toggle('active', mode === 'bundles');
    this.modeAllBookmarksBtn.classList.toggle('active', mode === 'all-bookmarks');
    
    // Show/hide mode content
    this.bundlesMode.classList.toggle('hidden', mode !== 'bundles');
    this.allBookmarksMode.classList.toggle('hidden', mode !== 'all-bookmarks');
    
    // Load content for the selected mode
    if (mode === 'all-bookmarks' && this.allBookmarks.length === 0) {
      this.loadAllBookmarks();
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

  async loadAllBookmarks() {
    try {
      this.showLoading();
      
      const allBookmarks = await this.api.getAllBookmarks();
      this.allBookmarks = allBookmarks;
      this.renderAllBookmarks();
      this.showMainContent();
    } catch (error) {
      console.error('Error loading all bookmarks:', error);
      this.showError('Failed to load bookmarks: ' + error.message);
    }
  }

  renderAllBookmarks() {
    if (this.allBookmarks.length === 0) {
      this.allBookmarksList.innerHTML = `
        <div class="empty-state">
          <p>No bookmarks found</p>
          <small>Create bookmarks in your Linkding server first</small>
        </div>
      `;
      return;
    }

    // Sort bookmarks based on preferences
    const sortedBookmarks = this.sortBookmarks([...this.allBookmarks]);

    this.allBookmarksList.innerHTML = sortedBookmarks.map(bookmark => this.renderBookmarkItem(bookmark)).join('');
    
    // Bind edit/delete buttons
    this.bindBookmarkEvents();
  }

  renderBookmarkItem(bookmark) {
    const title = bookmark.title || bookmark.url || 'Untitled';
    const description = bookmark.description || '';
    const notes = bookmark.notes || '';
    const tags = bookmark.tag_names || [];

    return `
      <div class="bookmark-item-editable" data-bookmark-id="${bookmark.id}">
        <div class="bookmark-editable-header">
          <div class="bookmark-editable-info">
            <div class="bookmark-title-editable">${Utils.truncateText(title, 50)}</div>
            <a href="${bookmark.url}" target="_blank" class="bookmark-url-editable">${Utils.truncateText(bookmark.url, 60)}</a>
            ${description ? `<div class="bookmark-description-editable">${Utils.truncateText(description, 150)}</div>` : ''}
            ${notes ? `<div class="bookmark-notes-editable">${Utils.truncateText(notes, 150)}</div>` : ''}
            ${tags.length > 0 ? `<div class="bookmark-tags">${tags.map(tag => `<span class="bookmark-tag">${tag}</span>`).join('')}</div>` : ''}
          </div>
          <div class="bookmark-editable-actions">
            <button class="btn btn-icon edit-bookmark-btn" data-bookmark-id="${bookmark.id}" title="Edit bookmark">✏️</button>
            <button class="btn btn-icon delete-bookmark-btn" data-bookmark-id="${bookmark.id}" title="Delete bookmark">🗑️</button>
          </div>
        </div>
        <div class="bookmark-edit-form" data-bookmark-id="${bookmark.id}">
          <form class="edit-bookmark-form">
            <textarea name="description" placeholder="Description">${description}</textarea>
            <textarea name="notes" placeholder="Notes">${notes}</textarea>
            <div class="bookmark-tags-container">
              <div class="bookmark-tags-display" data-bookmark-id="${bookmark.id}"></div>
              <div class="bookmark-tags-input-wrapper">
                <div class="bookmark-tags-input-inner" data-bookmark-id="${bookmark.id}">
                  <input type="text" class="tags-input" placeholder="Add tags..." autocomplete="off">
                </div>
                <div class="autocomplete-dropdown" style="display: none;"></div>
              </div>
            </div>
            <div class="form-actions" style="margin-top: 10px;">
              <button type="button" class="btn btn-primary btn-sm save-bookmark-btn">Save</button>
              <button type="button" class="btn btn-secondary btn-sm cancel-edit-btn">Cancel</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  renderTagsForEdit(bookmarkId, tags) {
    const container = document.querySelector(`[data-bookmark-id="${bookmarkId}"] .bookmark-tags-display`);
    if (!container) return;
    
    container.innerHTML = tags.map(tag => `
      <span class="tag-chip">
        ${tag}
        <button class="remove-tag" data-tag="${tag}">×</button>
      </span>
    `).join('');

    // Bind remove tag buttons
    container.querySelectorAll('.remove-tag').forEach(btn => {
      btn.addEventListener('click', () => {
        this.removeTagFromEdit(bookmarkId, btn.dataset.tag);
      });
    });
  }

  removeTagFromEdit(bookmarkId, tagToRemove) {
    const form = document.querySelector(`.bookmark-edit-form[data-bookmark-id="${bookmarkId}"]`);
    const tagsInput = form.querySelector('.tags-input');
    const currentTags = this.getTagsFromChips(bookmarkId);
    const filteredTags = currentTags.filter(tag => tag !== tagToRemove);
    
    // Re-render tags
    this.renderTagsForEdit(bookmarkId, filteredTags);
  }

  getTagsFromChips(bookmarkId) {
    const container = document.querySelector(`.bookmark-tags-display[data-bookmark-id="${bookmarkId}"]`);
    if (!container) return [];
    
    return Array.from(container.querySelectorAll('.tag-chip')).map(chip => 
      chip.textContent.replace('×', '').trim()
    );
  }

  getAllExistingTags() {
    // Get all unique tags from all bookmarks
    const allTags = new Set();
    this.allBookmarks.forEach(bookmark => {
      if (bookmark.tag_names) {
        bookmark.tag_names.forEach(tag => allTags.add(tag));
      }
    });
    return Array.from(allTags).sort();
  }

  setupTagInput(bookmarkId) {
    const form = document.querySelector(`.bookmark-edit-form[data-bookmark-id="${bookmarkId}"]`);
    if (!form) return;
    
    const tagsInput = form.querySelector('.tags-input');
    const tagsInputWrapper = form.querySelector('.bookmark-tags-input-wrapper');
    const autocompleteDropdown = tagsInputWrapper.querySelector('.autocomplete-dropdown');
    
    if (!tagsInput || !autocompleteDropdown) return;
    
    // Track selected autocomplete index
    let selectedIndex = -1;
    
    const existingTags = this.getAllExistingTags();
    
    // Handle input for tag autocomplete
    tagsInput.addEventListener('input', (e) => {
      const inputValue = e.target.value.trim();
      
      if (inputValue.length === 0) {
        autocompleteDropdown.style.display = 'none';
        return;
      }
      
      // Filter existing tags based on input
      const matchingTags = existingTags.filter(tag => 
        tag.toLowerCase().includes(inputValue.toLowerCase())
      ).slice(0, 5); // Limit to 5 suggestions
      
      if (matchingTags.length === 0) {
        autocompleteDropdown.style.display = 'none';
        return;
      }
      
      // Show autocomplete dropdown
      autocompleteDropdown.innerHTML = matchingTags.map(tag => 
        `<div class="autocomplete-item" data-tag="${tag}">${tag}</div>`
      ).join('');
      
      autocompleteDropdown.style.display = 'block';
      selectedIndex = -1;
      
      // Bind click events to autocomplete items
      autocompleteDropdown.querySelectorAll('.autocomplete-item').forEach(item => {
        item.addEventListener('click', () => {
          this.addTag(bookmarkId, item.dataset.tag);
          tagsInput.value = '';
          autocompleteDropdown.style.display = 'none';
        });
      });
    });
    
    // Handle keyboard navigation
    tagsInput.addEventListener('keydown', (e) => {
      const items = autocompleteDropdown.querySelectorAll('.autocomplete-item');
      
      if (items.length === 0) return;
      
      switch(e.key) {
        case 'ArrowDown':
          e.preventDefault();
          selectedIndex = Math.min(selectedIndex + 1, items.length - 1);
          items.forEach((item, idx) => {
            item.classList.toggle('active', idx === selectedIndex);
          });
          break;
          
        case 'ArrowUp':
          e.preventDefault();
          selectedIndex = Math.max(selectedIndex - 1, -1);
          items.forEach((item, idx) => {
            item.classList.toggle('active', idx === selectedIndex);
          });
          break;
          
        case 'Enter':
          e.preventDefault();
          if (selectedIndex >= 0 && items[selectedIndex]) {
            this.addTag(bookmarkId, items[selectedIndex].dataset.tag);
            tagsInput.value = '';
            autocompleteDropdown.style.display = 'none';
          } else if (e.target.value.trim()) {
            // Add new tag if no suggestion is selected
            const newTag = e.target.value.trim();
            if (newTag && !this.getTagsFromChips(bookmarkId).includes(newTag)) {
              this.addTag(bookmarkId, newTag);
              tagsInput.value = '';
            }
          }
          break;
          
        case 'Escape':
          autocompleteDropdown.style.display = 'none';
          break;
      }
    });
    
    // Close autocomplete when clicking outside
    document.addEventListener('click', (e) => {
      if (!tagsInputWrapper.contains(e.target)) {
        autocompleteDropdown.style.display = 'none';
      }
    });
  }
  
  addTag(bookmarkId, tag) {
    const currentTags = this.getTagsFromChips(bookmarkId);
    if (!currentTags.includes(tag)) {
      this.renderTagsForEdit(bookmarkId, [...currentTags, tag]);
    }
  }

  bindBookmarkEvents() {
    // Edit buttons
    this.allBookmarksList.querySelectorAll('.edit-bookmark-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bookmarkId = parseInt(e.target.dataset.bookmarkId);
        const bookmarkItem = this.allBookmarksList.querySelector(`[data-bookmark-id="${bookmarkId}"]`);
        const editForm = bookmarkItem.querySelector('.bookmark-edit-form');
        editForm.classList.toggle('active');
        
        if (editForm.classList.contains('active')) {
          // Initialize tag editing for this bookmark
          const bookmark = this.allBookmarks.find(b => b.id === bookmarkId);
          if (bookmark && bookmark.tag_names) {
            this.renderTagsForEdit(bookmarkId, bookmark.tag_names);
          }
          
          // Setup tag input with autocomplete
          this.setupTagInput(bookmarkId);
        }
      });
    });

    // Cancel edit buttons
    this.allBookmarksList.querySelectorAll('.cancel-edit-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bookmarkId = parseInt(e.target.closest('.bookmark-item-editable').dataset.bookmarkId);
        const bookmarkItem = this.allBookmarksList.querySelector(`[data-bookmark-id="${bookmarkId}"]`);
        const editForm = bookmarkItem.querySelector('.bookmark-edit-form');
        editForm.classList.remove('active');
        // Reload to reset form
        this.renderAllBookmarks();
      });
    });

    // Save buttons
    this.allBookmarksList.querySelectorAll('.save-bookmark-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const bookmarkId = parseInt(e.target.closest('.bookmark-item-editable').dataset.bookmarkId);
        const form = e.target.closest('.edit-bookmark-form');
        const description = form.querySelector('textarea[name="description"]').value;
        const notes = form.querySelector('textarea[name="notes"]').value;
        
        // Get tags from the chip display instead of input field
        const tags = this.getTagsFromChips(bookmarkId);
        
        await this.updateBookmark(bookmarkId, { description, notes, tag_names: tags });
      });
    });

    // Delete buttons
    this.allBookmarksList.querySelectorAll('.delete-bookmark-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const bookmarkId = parseInt(e.target.dataset.bookmarkId);
        if (confirm('Are you sure you want to delete this bookmark?')) {
          await this.deleteBookmark(bookmarkId);
        }
      });
    });
  }

  async updateBookmark(bookmarkId, data) {
    try {
      const result = await this.api.updateBookmark(bookmarkId, data);
      if (result) {
        Utils.showNotification('LinkTabs', 'Bookmark updated successfully');
        this.renderAllBookmarks(); // Reload to show changes
      }
    } catch (error) {
      console.error('Error updating bookmark:', error);
      Utils.showNotification('LinkTabs', 'Failed to update bookmark', 'error');
    }
  }

  async deleteBookmark(bookmarkId) {
    try {
      const result = await this.api.deleteBookmark(bookmarkId);
      if (result) {
        Utils.showNotification('LinkTabs', 'Bookmark deleted successfully');
        this.renderAllBookmarks(); // Reload to show changes
      }
    } catch (error) {
      console.error('Error deleting bookmark:', error);
      Utils.showNotification('LinkTabs', 'Failed to delete bookmark', 'error');
    }
  }

  handleSearchAll() {
    const searchTerm = this.searchAllInput.value.toLowerCase().trim();
    
    if (searchTerm) {
      this.allBookmarksList.querySelectorAll('.bookmark-item-editable').forEach(item => {
        const searchableText = item.textContent.toLowerCase();
        item.classList.toggle('hidden', !searchableText.includes(searchTerm));
      });
    } else {
      this.allBookmarksList.querySelectorAll('.bookmark-item-editable').forEach(item => {
        item.classList.remove('hidden');
      });
    }
  }

  async showQuickStartDialog() {
    try {
      // Check if already in a session
      const response = await this.sendMessage({ action: 'getSessionStatus' });
      if (response.success && response.data.isActive) {
        Utils.showNotification('LinkTabs', 'A session is already active', 'error');
        return;
      }

      // Get all tabs in the current window
      const tabs = await browser.tabs.query({ currentWindow: true });
      const validTabs = tabs.filter(tab => 
        tab.url && 
        !tab.url.startsWith('about:') && 
        !tab.url.startsWith('moz-extension:') &&
        !tab.url.startsWith('chrome-extension:')
      );

      if (validTabs.length === 0) {
        Utils.showNotification('LinkTabs', 'No valid tabs to create a bundle from', 'error');
        return;
      }

      // Create modal dialog
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;';
      
      const dialog = document.createElement('div');
      dialog.style.cssText = 'background: white; padding: 25px; border-radius: 12px; max-width: 500px; width: 90%; box-shadow: 0 10px 40px rgba(0,0,0,0.2);';
      dialog.innerHTML = `
        <h2 style="margin-top: 0;">Quick Start Session</h2>
        <p>Create a new bundle from ${validTabs.length} open tab${validTabs.length > 1 ? 's' : ''}</p>
        
        <div style="margin: 20px 0;">
          <label for="bundle-name-input" style="display: block; margin-bottom: 8px; font-weight: 600;">Bundle Name:</label>
          <input type="text" id="bundle-name-input" placeholder="My Session" style="width: 100%; padding: 12px; border: 2px solid #e1e8ed; border-radius: 6px; font-size: 16px;">
        </div>
        
        <div style="margin: 20px 0;">
          <label for="bundle-tag-input" style="display: block; margin-bottom: 8px; font-weight: 600;">Tag for all tabs:</label>
          <div class="bookmark-tags-input-wrapper">
            <div class="bookmark-tags-input-inner" id="quick-start-tags-input">
              <input type="text" id="bundle-tag-input" class="tags-input" placeholder="Add tag..." autocomplete="off">
            </div>
            <div class="autocomplete-dropdown" style="display: none;"></div>
          </div>
        </div>
        
        <div style="margin-top: 15px; display: flex; gap: 10px; justify-content: flex-end;">
          <button class="btn btn-secondary" id="cancel-quick-start">Cancel</button>
          <button class="btn btn-primary" id="confirm-quick-start">Create & Start</button>
        </div>
      `;
      
      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      
      // Setup autocomplete for tags
      const tagInput = dialog.querySelector('#bundle-tag-input');
      const autocompleteDropdown = dialog.querySelector('.autocomplete-dropdown');
      const existingTags = this.getAllExistingTags();
      let selectedTags = [];
      
      // Handle tag input with autocomplete
      tagInput.addEventListener('input', (e) => {
        const inputValue = e.target.value.trim();
        
        if (inputValue.length === 0) {
          autocompleteDropdown.style.display = 'none';
          return;
        }
        
        const matchingTags = existingTags.filter(tag => 
          tag.toLowerCase().includes(inputValue.toLowerCase())
        ).slice(0, 5);
        
        if (matchingTags.length === 0) {
          autocompleteDropdown.style.display = 'none';
          return;
        }
        
        autocompleteDropdown.innerHTML = matchingTags.map(tag => 
          `<div class="autocomplete-item">${tag}</div>`
        ).join('');
        
        autocompleteDropdown.style.display = 'block';
        
        autocompleteDropdown.querySelectorAll('.autocomplete-item').forEach(item => {
          item.addEventListener('click', () => {
            selectedTags = [item.textContent.trim()];
            tagInput.value = item.textContent.trim();
            autocompleteDropdown.style.display = 'none';
          });
        });
      });
      
      // Handle Enter key
      tagInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const value = e.target.value.trim();
          if (value) {
            selectedTags = [value];
          }
          autocompleteDropdown.style.display = 'none';
        }
      });
      
      // Confirm button
      dialog.querySelector('#confirm-quick-start').addEventListener('click', async () => {
        const bundleName = dialog.querySelector('#bundle-name-input').value.trim();
        const tagValue = tagInput.value.trim() || selectedTags[0] || '';
        
        if (!bundleName) {
          Utils.showNotification('LinkTabs', 'Please enter a bundle name', 'error');
          return;
        }
        
        document.body.removeChild(overlay);
        
        try {
          await this.createQuickStartSession(bundleName, tagValue, validTabs);
        } catch (error) {
          console.error('Error creating quick start session:', error);
          Utils.showNotification('LinkTabs', 'Failed to create session', 'error');
        }
      });
      
      // Cancel button
      dialog.querySelector('#cancel-quick-start').addEventListener('click', () => {
        document.body.removeChild(overlay);
      });
      
      // Close on outside click
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          document.body.removeChild(overlay);
        }
      });
      
      // Focus on bundle name input
      dialog.querySelector('#bundle-name-input').focus();
    } catch (error) {
      console.error('Error showing quick start dialog:', error);
      Utils.showNotification('LinkTabs', 'Error opening quick start dialog', 'error');
    }
  }

  async createQuickStartSession(bundleName, tag, tabs) {
    try {
      // Show loading state
      Utils.showNotification('LinkTabs', 'Creating bundle and adding tabs...', 'info');
      
      // Make sure we have a tag
      if (!tag) {
        tag = bundleName.toLowerCase().replace(/\s+/g, '-');
      }
      
      // Step 1: Create the bundle via API
      const bundleData = {
        name: bundleName,
        tag: tag
      };
      
      const createdBundle = await this.api.createBundle(bundleData);
      console.log('Created bundle:', createdBundle);
      
      // Step 2: Add all tabs as bookmarks with the tag
      let successCount = 0;
      for (const tab of tabs) {
        try {
          const bookmarkData = {
            url: tab.url,
            title: tab.title || Utils.extractTitleFromUrl(tab.url),
            tag_names: [tag]
          };
          
          await this.api.createBookmark(bookmarkData);
          successCount++;
        } catch (error) {
          console.warn(`Failed to add bookmark for ${tab.url}:`, error);
        }
      }
      
      console.log(`Created ${successCount} bookmarks with tag: ${tag}`);
      
      // Wait a bit for Linkding to process the bookmarks
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Reload bundles to show the new bundle
      await this.loadBundles();
      
      // Step 3: Start the session with the created bundle
      // Find the bundle in the reloaded list to ensure we have the correct ID
      const reloadedBundle = this.bundles.find(b => b.id === createdBundle.id || b.name === bundleName);
      
      if (reloadedBundle) {
        await this.startSession(reloadedBundle.id);
        Utils.showNotification('LinkTabs', `Session started with "${bundleName}"!`, 'success');
      } else {
        console.error('Could not find reloaded bundle', createdBundle, this.bundles);
        Utils.showNotification('LinkTabs', 'Created bundle but could not start session', 'error');
      }
    } catch (error) {
      console.error('Error creating quick start session:', error);
      Utils.showNotification('LinkTabs', 'Failed to create session: ' + error.message, 'error');
    }
  }

  async showDeleteBundleDialog(bundleId) {
    try {
      const bundle = this.bundles.find(b => b.id === bundleId);
      if (!bundle) {
        Utils.showNotification('LinkTabs', 'Bundle not found', 'error');
        return;
      }

      // Create modal dialog
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;';
      
      const dialog = document.createElement('div');
      dialog.style.cssText = 'background: white; padding: 25px; border-radius: 12px; max-width: 500px; width: 90%; box-shadow: 0 10px 40px rgba(0,0,0,0.2);';
      
      const bookmarkCount = bundle.bookmarks ? bundle.bookmarks.length : 0;
      
      dialog.innerHTML = `
        <h2 style="margin-top: 0;">Delete Bundle</h2>
        <p>Are you sure you want to delete the bundle <strong>"${bundle.name}"</strong>?</p>
        ${bookmarkCount > 0 ? `<p>This bundle contains ${bookmarkCount} bookmark${bookmarkCount > 1 ? 's' : ''}.</p>` : ''}
        
        <div style="margin: 20px 0;">
          <label style="display: flex; align-items: center; gap: 10px; cursor: pointer;">
            <input type="checkbox" id="delete-bookmarks" checked>
            <span>Also delete ${bookmarkCount} associated bookmark${bookmarkCount > 1 ? 's' : ''}</span>
          </label>
        </div>
        
        <div style="margin-top: 15px; display: flex; gap: 10px; justify-content: flex-end;">
          <button class="btn btn-secondary" id="cancel-delete-bundle">Cancel</button>
          <button class="btn btn-danger" id="confirm-delete-bundle">Delete Bundle</button>
        </div>
      `;
      
      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      
      // Confirm button
      dialog.querySelector('#confirm-delete-bundle').addEventListener('click', async () => {
        const deleteBookmarks = dialog.querySelector('#delete-bookmarks').checked;
        document.body.removeChild(overlay);
        
        try {
          await this.deleteBundle(bundleId, deleteBookmarks);
          Utils.showNotification('LinkTabs', 'Bundle deleted successfully', 'success');
        } catch (error) {
          console.error('Error deleting bundle:', error);
          Utils.showNotification('LinkTabs', 'Failed to delete bundle', 'error');
        }
      });
      
      // Cancel button
      dialog.querySelector('#cancel-delete-bundle').addEventListener('click', () => {
        document.body.removeChild(overlay);
      });
      
      // Close on outside click
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          document.body.removeChild(overlay);
        }
      });
    } catch (error) {
      console.error('Error showing delete bundle dialog:', error);
      Utils.showNotification('LinkTabs', 'Error opening delete dialog', 'error');
    }
  }

  async deleteBundle(bundleId, deleteBookmarks = false) {
    try {
      const bundle = this.bundles.find(b => b.id === bundleId);
      if (!bundle) {
        throw new Error('Bundle not found');
      }

      // If user wants to delete bookmarks, delete them first
      if (deleteBookmarks && bundle.bookmarks) {
        for (const bookmark of bundle.bookmarks) {
          try {
            await this.api.deleteBookmark(bookmark.id);
          } catch (error) {
            console.warn(`Failed to delete bookmark ${bookmark.id}:`, error);
          }
        }
      }

      // Delete the bundle
      await this.api.deleteBundle(bundleId);
      
      // Reload bundles to show updated list
      await this.loadBundles();
    } catch (error) {
      console.error('Error deleting bundle:', error);
      throw error;
    }
  }

  async showEditBundleDialog(bundleId) {
    try {
      const bundle = this.bundles.find(b => b.id === bundleId);
      if (!bundle) {
        Utils.showNotification('LinkTabs', 'Bundle not found', 'error');
        return;
      }

      // Create modal dialog
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;';
      
      const dialog = document.createElement('div');
      dialog.style.cssText = 'background: white; padding: 25px; border-radius: 12px; max-width: 500px; width: 90%; box-shadow: 0 10px 40px rgba(0,0,0,0.2);';
      
      const bookmarkCount = bundle.bookmarks ? bundle.bookmarks.length : 0;
      
      dialog.innerHTML = `
        <h2 style="margin-top: 0;">Edit Bundle</h2>
        
        <div style="margin: 20px 0;">
          <label for="edit-bundle-name" style="display: block; margin-bottom: 8px; font-weight: 600;">Bundle Name:</label>
          <input type="text" id="edit-bundle-name" value="${bundle.name}" placeholder="Bundle name" style="width: 100%; padding: 12px; border: 2px solid #e1e8ed; border-radius: 6px; font-size: 16px;">
        </div>
        
        <div style="margin: 20px 0;">
          <label for="edit-bundle-tag" style="display: block; margin-bottom: 8px; font-weight: 600;">Tag:</label>
          <input type="text" id="edit-bundle-tag" value="${bundle.any_tags || ''}" placeholder="Tag for filtering" style="width: 100%; padding: 12px; border: 2px solid #e1e8ed; border-radius: 6px; font-size: 16px;">
        </div>
        
        ${bookmarkCount > 0 ? `
          <div style="margin: 20px 0;">
            <label style="display: flex; align-items: center; gap: 10px; cursor: pointer;">
              <input type="checkbox" id="update-bookmark-tags" checked>
              <span>Update tags on ${bookmarkCount} bookmark${bookmarkCount > 1 ? 's' : ''}</span>
            </label>
          </div>
        ` : ''}
        
        <div style="margin-top: 15px; display: flex; gap: 10px; justify-content: flex-end;">
          <button class="btn btn-secondary" id="cancel-edit-bundle">Cancel</button>
          <button class="btn btn-primary" id="save-edit-bundle">Save</button>
        </div>
      `;
      
      overlay.appendChild(dialog);
      document.body.appendChild(overlay);
      
      // Confirm button
      dialog.querySelector('#save-edit-bundle').addEventListener('click', async () => {
        const bundleName = dialog.querySelector('#edit-bundle-name').value.trim();
        const bundleTag = dialog.querySelector('#edit-bundle-tag').value.trim();
        const updateBookmarkTags = bookmarkCount > 0 ? dialog.querySelector('#update-bookmark-tags').checked : false;
        
        if (!bundleName) {
          Utils.showNotification('LinkTabs', 'Bundle name cannot be empty', 'error');
          return;
        }
        
        document.body.removeChild(overlay);
        
        try {
          await this.updateBundle(bundleId, bundleName, bundleTag, updateBookmarkTags);
          Utils.showNotification('LinkTabs', 'Bundle updated successfully', 'success');
        } catch (error) {
          console.error('Error updating bundle:', error);
          Utils.showNotification('LinkTabs', 'Failed to update bundle', 'error');
        }
      });
      
      // Cancel button
      dialog.querySelector('#cancel-edit-bundle').addEventListener('click', () => {
        document.body.removeChild(overlay);
      });
      
      // Close on outside click
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          document.body.removeChild(overlay);
        }
      });
    } catch (error) {
      console.error('Error showing edit bundle dialog:', error);
      Utils.showNotification('LinkTabs', 'Error opening edit dialog', 'error');
    }
  }

  async updateBundle(bundleId, newName, newTag, updateBookmarkTags = false) {
    try {
      const bundle = this.bundles.find(b => b.id === bundleId);
      if (!bundle) {
        throw new Error('Bundle not found');
      }

      const updateData = {
        name: newName,
        any_tags: newTag,
        search: '',
        all_tags: '',
        excluded_tags: ''
      };
      
      // Update bundle via API
      await this.api.updateBundle(bundleId, updateData);
      
      // If user wants to update bookmark tags
      if (updateBookmarkTags && bundle.bookmarks && newTag) {
        for (const bookmark of bundle.bookmarks) {
          try {
            // Get current tags and update
            const currentTags = bookmark.tag_names || [];
            // Remove old bundle tag if exists
            const oldTag = bundle.any_tags;
            const updatedTags = currentTags.filter(t => t !== oldTag);
            updatedTags.push(newTag);
            
            await this.api.updateBookmark(bookmark.id, { tag_names: updatedTags });
          } catch (error) {
            console.warn(`Failed to update bookmark ${bookmark.id}:`, error);
          }
        }
      }
      
      // Reload bundles to show updated list
      await this.loadBundles();
    } catch (error) {
      console.error('Error updating bundle:', error);
      throw error;
    }
  }

  async handlePreferencesUpdate() {
    try {
      // Reload preferences
      this.preferences = await this.storage.getPreferences();
      console.log('Preferences reloaded:', this.preferences);
      
      // Refresh bundles with new sorting
      await this.refreshBundles();
    } catch (error) {
      console.error('Error handling preferences update:', error);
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
        
        // Auto-expand the bundle
        this.expandedBundles.add(bundleId);
        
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
      // Get the current window ID to pass to the background script
      const currentWindow = await browser.windows.getCurrent();
      const response = await this.sendMessage({ 
        action: 'endSession',
        windowId: currentWindow.id 
      });
      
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
    console.log('=== updateSessionStatus called ===');
    console.log('Status received:', status);
    console.log('status.isActive:', status.isActive);
    console.log('=== End updateSessionStatus ===\n');
    
    this.sessionStatus = status;
    
    if (status.isActive) {
      console.log('Setting session as ACTIVE in UI');
      // Update header status
      this.statusIndicator.textContent = '🟢';
      this.statusIndicator.className = 'status-indicator active';
      this.statusText.textContent = `Active: ${status.bundleName}`;
      
      // Update session controls section status
      if (this.sessionStatusIcon) {
        this.sessionStatusIcon.textContent = '🟢';
      }
      if (this.sessionStatusText) {
        this.sessionStatusText.textContent = `Active Session: ${status.bundleName}`;
        this.sessionStatusText.style.color = '#2ecc71';
      }
      
      this.endSessionBtn.classList.remove('hidden');
      
      // Show hint that "Add to Bundle" will use active session
      if (this.activeBundleHint) {
        this.activeBundleHint.classList.remove('hidden');
      }
    } else {
      console.log('Setting session as INACTIVE in UI');
      // Update header status
      this.statusIndicator.textContent = '⚪';
      this.statusIndicator.className = 'status-indicator inactive';
      this.statusText.textContent = 'No active session';
      
      // Update session controls section status
      if (this.sessionStatusIcon) {
        this.sessionStatusIcon.textContent = '⚪';
      }
      if (this.sessionStatusText) {
        this.sessionStatusText.textContent = 'No active session';
        this.sessionStatusText.style.color = '#7f8c8d';
      }
      
      this.endSessionBtn.classList.add('hidden');
      
      // Hide hint when no active session
      if (this.activeBundleHint) {
        this.activeBundleHint.classList.add('hidden');
      }
    }
    
    // Update quick start button visibility
    this.updateQuickStartButton();
  }

  async updateQuickStartButton() {
    try {
      if (!this.quickStartBtn) return;
      
      // Show button only if no session is active
      if (this.sessionStatus && this.sessionStatus.isActive) {
        this.quickStartBtn.classList.add('hidden');
        return;
      }
      
      // Get tab count for the button text
      const tabs = await browser.tabs.query({ currentWindow: true });
      const validTabs = tabs.filter(tab => 
        tab.url && 
        !tab.url.startsWith('about:') && 
        !tab.url.startsWith('moz-extension:') &&
        !tab.url.startsWith('chrome-extension:')
      );
      
      const tabCount = validTabs.length;
      
      console.log(`Updating quick start button - Total tabs: ${tabs.length}, Valid tabs: ${tabCount}`);
      
      // Update button text with tab count
      this.quickStartBtn.textContent = `Quick Start Session (${tabCount} tabs)`;
      this.quickStartBtn.classList.remove('hidden');
    } catch (error) {
      console.error('Error updating quick start button:', error);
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

    // Sort bundles based on preferences
    const sortedBundles = this.sortBundles([...this.bundles]);

    this.bundlesList.innerHTML = sortedBundles.map(bundle => {
      const isActive = this.sessionStatus?.isActive && this.sessionStatus.bundleId === bundle.id;
      const isDisabled = this.sessionStatus?.isActive && !isActive;
      const isExpanded = this.expandedBundles.has(bundle.id);
      const bookmarkCount = bundle.bookmarks ? bundle.bookmarks.length : 0;
      
      return `
        <div class="bundle-item ${isActive ? 'active' : ''} ${isDisabled ? 'disabled' : ''}">
          <div class="bundle-content" data-bundle-id="${bundle.id}">
            <div class="bundle-info">
              <h3 class="bundle-name">${Utils.truncateText(bundle.name, 25)}</h3>
              <div class="bundle-bookmark-count">${bookmarkCount} bookmarks</div>
              <div class="bundle-details">
                ${bundle.any_tags ? `<div class="bundle-detail-item"><span class="detail-label">Tag:</span> <span class="detail-value">${bundle.any_tags}</span></div>` : ''}
                ${bundle.search ? `<div class="bundle-detail-item"><span class="detail-label">Search:</span> <span class="detail-value">${bundle.search}</span></div>` : ''}
              </div>
            </div>
            <div class="bundle-actions-right">
              <div class="bundle-actions-main">
                ${isActive ? 
                  '<span class="active-indicator">Active Session</span>' :
                  `<button class="btn btn-primary start-session-btn" 
                           data-bundle-id="${bundle.id}" 
                           ${isDisabled ? 'disabled' : ''}>
                     Start Session
                   </button>`
                }
              </div>
              ${!isActive ? `
                <div class="bundle-actions-secondary">
                  <button class="btn btn-icon edit-bundle-btn" 
                          data-bundle-id="${bundle.id}" 
                          title="Edit bundle">
                    ✏️
                  </button>
                  <button class="btn btn-icon delete-bundle-btn" 
                          data-bundle-id="${bundle.id}" 
                          title="Delete bundle">
                    🗑️
                  </button>
                </div>
              ` : ''}
            </div>
          </div>
          <div class="bundle-expand-container">
            <button class="btn btn-icon expand-btn" 
                    data-bundle-id="${bundle.id}" 
                    title="${isExpanded ? 'Collapse' : 'Expand'}">
              ${isExpanded ? '▼' : '▶'}
            </button>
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
    
    // Apply search filter if active
    this.applySearchFilter();
  }

  handleSearch() {
    const searchTerm = this.searchInput.value.toLowerCase().trim();
    
    if (searchTerm) {
      // Filter bookmarks based on search
      this.bundlesList.querySelectorAll('.bundle-item').forEach(bundleItem => {
        let hasMatchingBookmark = false;
        
        bundleItem.querySelectorAll('.bookmark-item').forEach(bookmarkItem => {
          const searchableText = bookmarkItem.dataset.searchable.toLowerCase();
          
          if (searchableText.includes(searchTerm)) {
            bookmarkItem.classList.remove('hidden');
            hasMatchingBookmark = true;
          } else {
            bookmarkItem.classList.add('hidden');
          }
        });
        
        // Hide bundles with no visible bookmarks
        const bundleElement = bundleItem.closest('.bundle-item');
        if (bundleElement && !hasMatchingBookmark) {
          bundleElement.classList.add('hidden');
        } else if (bundleElement) {
          bundleElement.classList.remove('hidden');
        }
      });
    } else {
      // Show all when search is cleared
      this.bundlesList.querySelectorAll('.bookmark-item, .bundle-item').forEach(item => {
        item.classList.remove('hidden');
      });
    }
  }

  applySearchFilter() {
    if (this.searchInput.value) {
      this.handleSearch();
    }
  }

  renderBundleBookmarks(bundle) {
    if (!bundle.bookmarks || bundle.bookmarks.length === 0) {
      return '<div class="empty-bookmarks">No bookmarks in this bundle</div>';
    }

    // Sort bookmarks based on preferences
    const sortedBookmarks = this.sortBookmarks([...bundle.bookmarks]);

    return sortedBookmarks.map(bookmark => {
      // Log bookmark structure to debug tags
      console.log('Bookmark data:', { id: bookmark.id, url: bookmark.url, tag_names: bookmark.tag_names });
      
      return `
      <div class="bookmark-item" 
           data-searchable="${Utils.truncateText(bookmark.title || bookmark.url, 100)} ${bookmark.url} ${bookmark.description || ''} ${bookmark.tag_names ? bookmark.tag_names.join(' ') : ''}"
           data-url="${bookmark.url}"
           data-bookmark-id="${bookmark.id}">
        <div class="bookmark-info">
          <h4 class="bookmark-title">${Utils.truncateText(bookmark.title || bookmark.url, 30)}</h4>
          <p class="bookmark-url">${Utils.truncateText(bookmark.url, 40)}</p>
          ${bookmark.description ? `<p class="bookmark-description">${Utils.truncateText(bookmark.description, 50)}</p>` : ''}
          ${bookmark.tag_names && bookmark.tag_names.length > 0 ? `
            <div class="bookmark-tags">
              ${bookmark.tag_names.map(tag => `<span class="bookmark-tag">${tag}</span>`).join('')}
            </div>
          ` : ''}
        </div>
        <div class="bookmark-actions">
          <button class="btn btn-icon edit-tags-bundle-btn" 
                  data-bookmark-id="${bookmark.id}" 
                  title="Edit tags">
            ✏️
          </button>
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
      `;
    }).join('');
  }

  sortBundles(bundles) {
    const sortBy = this.preferences.bundleSortBy || 'name';
    const sortOrder = this.preferences.bundleSortOrder || 'asc';
    const ascending = sortOrder === 'asc';
    
    bundles.sort((a, b) => {
      let comparison = 0;
      
      switch (sortBy) {
        case 'name':
          comparison = a.name.localeCompare(b.name);
          break;
        case 'lastModified':
          comparison = (a.date_modified || a.date_created || '').localeCompare(b.date_modified || b.date_created || '');
          break;
        case 'dateAdded':
          comparison = (a.date_created || '').localeCompare(b.date_created || '');
          break;
        default:
          return 0;
      }
      
      return ascending ? comparison : -comparison;
    });
    
    return bundles;
  }

  sortBookmarks(bookmarks) {
    const sortBy = this.preferences.bookmarkSortBy || 'dateAdded';
    const sortOrder = this.preferences.bookmarkSortOrder || 'desc';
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

    // Edit bundle buttons
    this.bundlesList.querySelectorAll('.edit-bundle-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const bundleId = parseInt(e.target.dataset.bundleId);
        await this.showEditBundleDialog(bundleId);
      });
    });

    // Edit tags buttons
    this.bundlesList.querySelectorAll('.edit-tags-bundle-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bookmarkId = parseInt(e.target.dataset.bookmarkId);
        this.showBundleTagEditor(bookmarkId);
      });
    });

    // Delete bundle buttons
    this.bundlesList.querySelectorAll('.delete-bundle-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const bundleId = parseInt(e.target.dataset.bundleId);
        await this.showDeleteBundleDialog(bundleId);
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

    // Highlight current active tab
    this.highlightActiveTab();
  }

  highlightActiveTab() {
    if (!this.currentTab || !this.currentTab.url) return;
    
    const currentUrl = this.currentTab.url;
    
    // Remove all previous highlights
    this.bundlesList.querySelectorAll('.bookmark-item').forEach(item => {
      item.classList.remove('tab-active');
    });
    
    // Highlight the current tab
    this.bundlesList.querySelectorAll('.bookmark-item').forEach(item => {
      if (item.dataset.url === currentUrl) {
        item.classList.add('tab-active');
        // Scroll into view if needed
        item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  }

  async showBundleTagEditor(bookmarkId) {
    // Find bookmark from bundles or all bookmarks
    let bookmark = this.bundles.flatMap(b => b.bookmarks || []).find(b => b.id === bookmarkId);
    
    if (!bookmark) {
      bookmark = this.allBookmarks.find(b => b.id === bookmarkId);
    }
    
    if (!bookmark) {
      console.error('Bookmark not found for editing');
      Utils.showNotification('LinkTabs', 'Bookmark not found', 'error');
      return;
    }

    // Create a modal-style dialog for tag editing
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;';
    
    const dialog = document.createElement('div');
    dialog.style.cssText = 'background: white; padding: 20px; border-radius: 12px; max-width: 500px; width: 90%; box-shadow: 0 10px 40px rgba(0,0,0,0.2);';
    dialog.innerHTML = `
      <h3 style="margin-top: 0;">Edit Tags: ${Utils.truncateText(bookmark.title || bookmark.url, 40)}</h3>
      <div class="bookmark-tags-container">
        <div class="bookmark-tags-display" id="bundle-tags-display-${bookmark.id}"></div>
        <div class="bookmark-tags-input-wrapper">
          <div class="bookmark-tags-input-inner" id="bundle-tags-input-${bookmark.id}">
            <input type="text" class="tags-input bundle-tags-input-${bookmark.id}" placeholder="Add tags..." autocomplete="off">
          </div>
          <div class="autocomplete-dropdown bundle-autocomplete-${bookmark.id}" style="display: none;"></div>
        </div>
      </div>
      <div style="margin-top: 15px; display: flex; gap: 10px; justify-content: flex-end;">
        <button class="btn btn-secondary btn-sm" id="cancel-bundle-tags">Cancel</button>
        <button class="btn btn-primary btn-sm" id="save-bundle-tags">Save</button>
      </div>
    `;
    
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    
    // Initialize tags display
    this.renderBundleTagsForEdit(bookmark.id, bookmark.tag_names || [], dialog);
    
    // Setup tag input handlers
    const tagsInput = dialog.querySelector(`.bundle-tags-input-${bookmark.id}`);
    const autocompleteDropdown = dialog.querySelector(`.bundle-autocomplete-${bookmark.id}`);
    const displayDiv = dialog.querySelector(`#bundle-tags-display-${bookmark.id}`);
    
    const existingTags = this.getAllExistingTags();
    let selectedIndex = -1;
    
    // Handle input
    tagsInput.addEventListener('input', (e) => {
      const inputValue = e.target.value.trim();
      
      if (inputValue.length === 0) {
        autocompleteDropdown.style.display = 'none';
        return;
      }
      
      const matchingTags = existingTags.filter(tag => 
        tag.toLowerCase().includes(inputValue.toLowerCase())
      ).slice(0, 5);
      
      if (matchingTags.length === 0) {
        autocompleteDropdown.style.display = 'none';
        return;
      }
      
      autocompleteDropdown.innerHTML = matchingTags.map(tag => 
        `<div class="autocomplete-item" data-tag="${tag}">${tag}</div>`
      ).join('');
      
      autocompleteDropdown.style.display = 'block';
      selectedIndex = -1;
      
      // Highlight first item by default
      const firstItem = autocompleteDropdown.querySelector('.autocomplete-item');
      if (firstItem) {
        firstItem.classList.add('active');
        selectedIndex = 0;
      }
      
      autocompleteDropdown.querySelectorAll('.autocomplete-item').forEach(item => {
        item.addEventListener('click', () => {
          this.addBundleTag(bookmark.id, item.dataset.tag, displayDiv);
          tagsInput.value = '';
          autocompleteDropdown.style.display = 'none';
          selectedIndex = -1;
        });
      });
    });
    
    // Handle keyboard
    tagsInput.addEventListener('keydown', (e) => {
      const items = autocompleteDropdown.querySelectorAll('.autocomplete-item');
      
      if (items.length === 0) {
        // If no autocomplete, allow Enter to add new tag
        if (e.key === 'Enter' && e.target.value.trim()) {
          const newTag = e.target.value.trim();
          const currentTags = Array.from(displayDiv.querySelectorAll('.tag-chip')).map(chip => 
            chip.textContent.replace('×', '').trim()
          );
          if (!currentTags.includes(newTag)) {
            this.addBundleTag(bookmark.id, newTag, displayDiv);
            tagsInput.value = '';
          }
          e.preventDefault();
        }
        return;
      }
      
      switch(e.key) {
        case 'ArrowDown':
          e.preventDefault();
          selectedIndex = Math.min(selectedIndex + 1, items.length - 1);
          items.forEach((item, idx) => {
            item.classList.toggle('active', idx === selectedIndex);
          });
          break;
          
        case 'ArrowUp':
          e.preventDefault();
          selectedIndex = Math.max(selectedIndex - 1, -1);
          items.forEach((item, idx) => {
            item.classList.toggle('active', idx === selectedIndex);
          });
          break;
          
        case 'Enter':
          e.preventDefault();
          if (selectedIndex >= 0 && items[selectedIndex]) {
            this.addBundleTag(bookmark.id, items[selectedIndex].dataset.tag, displayDiv);
            tagsInput.value = '';
            autocompleteDropdown.style.display = 'none';
            selectedIndex = -1;
          } else if (e.target.value.trim()) {
            const newTag = e.target.value.trim();
            const currentTags = Array.from(displayDiv.querySelectorAll('.tag-chip')).map(chip => 
              chip.textContent.replace('×', '').trim()
            );
            if (!currentTags.includes(newTag)) {
              this.addBundleTag(bookmark.id, newTag, displayDiv);
              tagsInput.value = '';
            }
          }
          break;
        case 'Escape':
          autocompleteDropdown.style.display = 'none';
          selectedIndex = -1;
          break;
      }
    });
    
    // Handle save
    dialog.querySelector('#save-bundle-tags').addEventListener('click', async () => {
      const tags = Array.from(displayDiv.querySelectorAll('.tag-chip')).map(chip => 
        chip.textContent.replace('×', '').trim()
      );
      
      try {
        await this.api.updateBookmark(bookmark.id, { tag_names: tags });
        Utils.showNotification('LinkTabs', 'Tags updated successfully');
        document.body.removeChild(overlay);
        this.refreshBundles();
      } catch (error) {
        console.error('Error updating tags:', error);
        Utils.showNotification('LinkTabs', 'Failed to update tags', 'error');
      }
    });
    
    // Cancel
    dialog.querySelector('#cancel-bundle-tags').addEventListener('click', () => {
      document.body.removeChild(overlay);
    });
    
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        document.body.removeChild(overlay);
      }
    });
  }

  renderBundleTagsForEdit(bookmarkId, tags, container) {
    const displayDiv = container.querySelector(`#bundle-tags-display-${bookmarkId}`);
    if (!displayDiv) return;
    
    displayDiv.innerHTML = tags.map(tag => `
      <span class="tag-chip">
        ${tag}
        <button class="remove-tag" data-tag="${tag}">×</button>
      </span>
    `).join('');

    // Bind remove buttons
    displayDiv.querySelectorAll('.remove-tag').forEach(btn => {
      btn.addEventListener('click', () => {
        btn.parentElement.remove();
      });
    });
  }

  addBundleTag(bookmarkId, tag, displayDiv) {
    const currentTags = Array.from(displayDiv.querySelectorAll('.tag-chip')).map(chip => 
      chip.textContent.replace('×', '').trim()
    );
    
    if (!currentTags.includes(tag)) {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.innerHTML = `${tag}<button class="remove-tag">×</button>`;
      
      // Bind remove button
      chip.querySelector('.remove-tag').addEventListener('click', () => {
        chip.remove();
      });
      
      displayDiv.appendChild(chip);
    }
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
