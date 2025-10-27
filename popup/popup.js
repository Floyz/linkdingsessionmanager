/**
 * Popup UI JavaScript for LinkTabs extension
 */

class PopupManager {
  constructor() {
    this.storage = new StorageManager();
    this.api = new LinkdingAPI();
    this.bundles = [];
    this.allBookmarks = [];
    this.sessionStatus = null;
    this.expandedBundles = new Set();
    this.currentMode = 'bundles'; // 'bundles' or 'all-bookmarks'
    
    this.initializeElements();
    this.bindEvents();
    this.initialize();
  }

  initializeElements() {
    // Main containers
    this.loadingState = document.getElementById('loadingState');
    this.errorState = document.getElementById('errorState');
    this.notConfiguredState = document.getElementById('notConfiguredState');
    this.mainContent = document.getElementById('mainContent');
    
    // Session status (only for section header)
    this.statusIndicator2 = document.getElementById('statusIndicator2');
    this.statusText2 = document.getElementById('statusText2');
    
    // Buttons
    this.endSessionBtn = document.getElementById('endSessionBtn');
    this.quickStartBtn = document.getElementById('quickStartBtn');
    this.refreshBtn = document.getElementById('refreshBtn');
    this.openOptions = document.getElementById('openOptions');
    this.openSettingsBtn = document.getElementById('openSettings');
    this.openSidebar = document.getElementById('openSidebar');
    this.retryBtn = document.getElementById('retryBtn');
    
    // Content
    this.bundlesList = document.getElementById('bundlesList');
    this.allBookmarksList = document.getElementById('allBookmarksList');
    this.errorMessage = document.getElementById('errorMessage');
    this.searchInput = document.getElementById('searchInput');
    this.searchAllInput = document.getElementById('searchAllInput');
    
    // Mode switcher
    this.modeBundlesBtn = document.getElementById('modeBundles');
    this.modeAllBookmarksBtn = document.getElementById('modeAllBookmarks');
    this.bundlesMode = document.getElementById('bundlesMode');
    this.allBookmarksMode = document.getElementById('allBookmarksMode');
    
    // Buttons
    this.refreshAllBtn = document.getElementById('refreshAllBtn');
  }

  bindEvents() {
    this.refreshBtn.addEventListener('click', () => this.loadBundles());
    this.endSessionBtn.addEventListener('click', () => this.endSession());
    this.quickStartBtn.addEventListener('click', () => this.showQuickStartDialog());
    this.openOptions.addEventListener('click', () => this.openOptionsPage());
    this.openSettingsBtn.addEventListener('click', () => this.openOptionsPage());
    this.openSidebar.addEventListener('click', () => this.openSidebarPanel());
    this.retryBtn.addEventListener('click', () => this.initialize());
    
    // Search input
    if (this.searchInput) {
      this.searchInput.addEventListener('input', (e) => this.handleSearch(e.target.value));
    }
    if (this.searchAllInput) {
      this.searchAllInput.addEventListener('input', (e) => this.handleSearchAll(e.target.value));
    }
    
    // Mode switcher
    if (this.modeBundlesBtn) {
      this.modeBundlesBtn.addEventListener('click', () => this.switchMode('bundles'));
    }
    if (this.modeAllBookmarksBtn) {
      this.modeAllBookmarksBtn.addEventListener('click', () => this.switchMode('all-bookmarks'));
    }
    
    // Refresh all button
    if (this.refreshAllBtn) {
      this.refreshAllBtn.addEventListener('click', () => this.loadAllBookmarks());
    }
  }

  handleSearch(searchTerm) {
    const filtered = this.bundles.filter(bundle => 
      bundle.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (bundle.search && bundle.search.toLowerCase().includes(searchTerm.toLowerCase()))
    );
    this.renderBundles(filtered);
  }

  handleSearchAll(searchTerm) {
    if (!searchTerm) {
      this.renderAllBookmarks();
      return;
    }
    
    const filtered = this.allBookmarks.filter(bookmark => {
      const title = (bookmark.title || '').toLowerCase();
      const url = (bookmark.url || '').toLowerCase();
      const description = (bookmark.description || '').toLowerCase();
      const tags = (bookmark.tag_names || []).join(' ').toLowerCase();
      const searchLower = searchTerm.toLowerCase();
      
      return title.includes(searchLower) || 
             url.includes(searchLower) || 
             description.includes(searchLower) || 
             tags.includes(searchLower);
    });
    
    this.renderAllBookmarks(filtered);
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
      
      // Load session status and bundles
      await Promise.all([
        this.loadSessionStatus(),
        this.loadBundles()
      ]);
      
      this.showMainContent();
    } catch (error) {
      console.error('Error initializing popup:', error);
      this.showError('Failed to initialize: ' + error.message);
    }
  }

  async loadSessionStatus() {
    try {
      // Get the current window ID to pass to the background script
      const currentWindow = await browser.windows.getCurrent();
      const response = await this.sendMessage({ 
        action: 'getSessionStatus',
        windowId: currentWindow.id 
      });
      if (response.success) {
        this.updateSessionStatus(response.data);
        await this.updateQuickStartButton();
      }
    } catch (error) {
      console.error('Error loading session status:', error);
    }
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
      
      // Update button text with tab count
      this.quickStartBtn.textContent = `Create New Session (${tabCount} tabs)`;
      this.quickStartBtn.classList.remove('hidden');
    } catch (error) {
      console.error('Error updating quick start button:', error);
    }
  }

  async loadBundles() {
    try {
      this.showLoading();
      
      const response = await this.sendMessage({ action: 'getBundles' });
      if (response.success) {
        this.bundles = response.data;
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

  async showQuickStartDialog() {
    const bundleName = prompt('Enter bundle name:');
    if (!bundleName) return;
    
    const bundleTag = prompt('Enter tag to apply to all tabs:');
    if (!bundleTag) return;
    
    try {
      // Get current tabs
      const tabs = await browser.tabs.query({ currentWindow: true });
      const validTabs = tabs.filter(tab => 
        tab.url && 
        !tab.url.startsWith('about:') && 
        !tab.url.startsWith('moz-extension:') &&
        !tab.url.startsWith('chrome-extension:')
      );
      
      if (validTabs.length === 0) {
        alert('No valid tabs to add to bundle');
        return;
      }
      
      const response = await this.sendMessage({
        action: 'quickStartSession',
        bundleName: bundleName,
        tag: bundleTag,
        tabs: validTabs.map(tab => ({ url: tab.url, title: tab.title }))
      });
      
      if (response.success) {
        await this.loadSessionStatus();
        await this.loadBundles();
      } else {
        throw new Error(response.error || 'Failed to create quick start session');
      }
    } catch (error) {
      console.error('Error creating quick start session:', error);
      alert('Failed to create quick start session: ' + error.message);
    }
  }

  updateSessionStatus(status) {
    this.sessionStatus = status;
    
    if (status.isActive) {
      // Update section header status
      if (this.statusIndicator2) {
        this.statusIndicator2.textContent = '🟢';
        this.statusIndicator2.className = 'status-indicator active';
      }
      if (this.statusText2) {
        this.statusText2.textContent = `(${status.bundleName})`;
        this.statusText2.style.color = '#2ecc71';
      }
      
      this.endSessionBtn.classList.remove('hidden');
    } else {
      // Update section header status
      if (this.statusIndicator2) {
        this.statusIndicator2.textContent = '';
        this.statusIndicator2.className = '';
      }
      if (this.statusText2) {
        this.statusText2.textContent = '';
      }
      
      this.endSessionBtn.classList.add('hidden');
    }
  }

  renderBundles(bundlesToRender = null) {
    const bundles = bundlesToRender || this.bundles;
    
    if (bundles.length === 0) {
      this.bundlesList.innerHTML = `
        <div class="empty-state">
          <p>No bundles found</p>
          <small>Create bundles in your Linkding server first</small>
        </div>
      `;
      return;
    }

    this.bundlesList.innerHTML = bundles.map(bundle => {
      const isActive = this.sessionStatus?.isActive && this.sessionStatus.bundleId === bundle.id;
      const isDisabled = this.sessionStatus?.isActive && !isActive;
      const isExpanded = this.expandedBundles.has(bundle.id);
      const bookmarks = bundle.bookmarks || [];
      
      return `
        <div class="bundle-item ${isActive ? 'active' : ''} ${isDisabled ? 'disabled' : ''}">
          <div class="bundle-info">
            <h3 class="bundle-name">${Utils.truncateText(bundle.name, 30)}</h3>
            ${bundle.any_tags ? `<div class="bundle-details"><span class="detail-label">Tag:</span> <span class="detail-value">${bundle.any_tags}</span></div>` : ''}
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
            <button class="btn btn-icon expand-bundle-btn" 
                    data-bundle-id="${bundle.id}" 
                    title="${isExpanded ? 'Collapse' : 'Expand'}">
              ${isExpanded ? '▼' : '▶'}
            </button>
          </div>
          ${isExpanded ? `
            <div class="bundle-bookmarks">
              ${bookmarks.length > 0 ? bookmarks.map(bookmark => `
                <div class="bookmark-item">
                  <h4>${Utils.truncateText(bookmark.title || bookmark.url, 40)}</h4>
                  <p class="bookmark-url">${Utils.truncateText(bookmark.url, 60)}</p>
                </div>
              `).join('') : '<p>No bookmarks in this bundle</p>'}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    // Bind start session buttons
    this.bundlesList.querySelectorAll('.start-session-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bundleId = parseInt(e.target.dataset.bundleId);
        this.startSession(bundleId);
      });
    });
    
    // Bind expand buttons
    this.bundlesList.querySelectorAll('.expand-bundle-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const bundleId = parseInt(e.target.dataset.bundleId);
        await this.toggleExpand(bundleId);
      });
    });
    
    // Bind edit buttons
    this.bundlesList.querySelectorAll('.edit-bundle-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const bundleId = parseInt(e.target.dataset.bundleId);
        await this.showEditBundleDialog(bundleId);
      });
    });
    
    // Bind delete buttons
    this.bundlesList.querySelectorAll('.delete-bundle-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const bundleId = parseInt(e.target.dataset.bundleId);
        await this.showDeleteBundleDialog(bundleId);
      });
    });
  }

  async showDeleteBundleDialog(bundleId) {
    try {
      const bundle = this.bundles.find(b => b.id === bundleId);
      if (!bundle) {
        alert('Bundle not found');
        return;
      }

      // Load bookmarks if not already loaded
      if (!bundle.bookmarks) {
        try {
          const response = await this.sendMessage({ 
            action: 'getBookmarksForBundle', 
            bundleId: bundleId 
          });
          if (response.success) {
            bundle.bookmarks = response.data;
          }
        } catch (error) {
          console.error('Error loading bookmarks for bundle:', error);
        }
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
          alert('Bundle deleted successfully');
        } catch (error) {
          console.error('Error deleting bundle:', error);
          alert('Failed to delete bundle');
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
      alert('Error opening delete dialog');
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
            await this.sendMessage({
              action: 'deleteBookmark',
              bookmarkId: bookmark.id
            });
          } catch (error) {
            console.warn(`Failed to delete bookmark ${bookmark.id}:`, error);
          }
        }
      }

      // Delete the bundle
      const response = await this.sendMessage({ 
        action: 'deleteBundle', 
        bundleId: bundleId 
      });
      
      if (response.success) {
        await this.loadBundles();
      } else {
        throw new Error(response.error || 'Failed to delete bundle');
      }
    } catch (error) {
      console.error('Error deleting bundle:', error);
      throw error;
    }
  }

  async showEditBundleDialog(bundleId) {
    try {
      const bundle = this.bundles.find(b => b.id === bundleId);
      if (!bundle) {
        alert('Bundle not found');
        return;
      }

      // Load bookmarks if not already loaded
      if (!bundle.bookmarks) {
        try {
          const response = await this.sendMessage({ 
            action: 'getBookmarksForBundle', 
            bundleId: bundleId 
          });
          if (response.success) {
            bundle.bookmarks = response.data;
          }
        } catch (error) {
          console.error('Error loading bookmarks for bundle:', error);
        }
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
      
      // Save button
      dialog.querySelector('#save-edit-bundle').addEventListener('click', async () => {
        const bundleName = dialog.querySelector('#edit-bundle-name').value.trim();
        const bundleTag = dialog.querySelector('#edit-bundle-tag').value.trim();
        const updateBookmarkTags = bookmarkCount > 0 ? dialog.querySelector('#update-bookmark-tags').checked : false;
        
        if (!bundleName) {
          alert('Bundle name is required');
          return;
        }
        
        try {
          document.body.removeChild(overlay);
          await this.updateBundle(bundleId, bundleName, bundleTag, updateBookmarkTags);
          alert('Bundle updated successfully');
        } catch (error) {
          console.error('Error updating bundle:', error);
          alert('Failed to update bundle');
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
      alert('Error opening edit dialog');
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
      const response = await this.sendMessage({
        action: 'updateBundle',
        bundleId: bundleId,
        bundleData: updateData
      });
      
      if (!response.success) {
        throw new Error(response.error || 'Failed to update bundle');
      }
      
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
            
            await this.sendMessage({
              action: 'updateBookmark',
              bookmarkId: bookmark.id,
              bookmarkData: { tag_names: updatedTags }
            });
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

  async toggleExpand(bundleId) {
    if (this.expandedBundles.has(bundleId)) {
      this.expandedBundles.delete(bundleId);
    } else {
      this.expandedBundles.add(bundleId);
      
      // Load bookmarks for this bundle if not already loaded
      const bundle = this.bundles.find(b => b.id === bundleId);
      if (bundle && !bundle.bookmarks) {
        try {
          const response = await this.sendMessage({ 
            action: 'getBookmarksForBundle', 
            bundleId: bundleId 
          });
          if (response.success) {
            bundle.bookmarks = response.data;
          }
        } catch (error) {
          console.error('Error loading bookmarks for bundle:', error);
        }
      }
    }
    
    this.renderBundles();
  }

  async deleteBundle(bundleId) {
    const bundle = this.bundles.find(b => b.id === bundleId);
    if (!bundle) return;
    
    if (!confirm(`Delete bundle "${bundle.name}"? This will NOT delete the bookmarks.`)) {
      return;
    }
    
    try {
      const response = await this.sendMessage({ 
        action: 'deleteBundle', 
        bundleId: bundleId 
      });
      
      if (response.success) {
        await this.loadBundles();
      } else {
        throw new Error(response.error || 'Failed to delete bundle');
      }
    } catch (error) {
      console.error('Error deleting bundle:', error);
      alert('Failed to delete bundle: ' + error.message);
    }
  }

  openOptionsPage() {
    browser.runtime.openOptionsPage();
  }

  openSidebarPanel() {
    browser.sidebarAction.open();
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

  switchMode(mode) {
    this.currentMode = mode;
    
    // Update button states
    if (this.modeBundlesBtn) {
      this.modeBundlesBtn.classList.toggle('active', mode === 'bundles');
    }
    if (this.modeAllBookmarksBtn) {
      this.modeAllBookmarksBtn.classList.toggle('active', mode === 'all-bookmarks');
    }
    
    // Update content visibility
    if (this.bundlesMode) {
      this.bundlesMode.classList.toggle('hidden', mode !== 'bundles');
    }
    if (this.allBookmarksMode) {
      this.allBookmarksMode.classList.toggle('hidden', mode !== 'all-bookmarks');
    }
    
    // Load data for the selected mode
    if (mode === 'all-bookmarks' && this.allBookmarks.length === 0) {
      this.loadAllBookmarks();
    }
  }

  async loadAllBookmarks() {
    try {
      const response = await this.sendMessage({ action: 'getAllBookmarks' });
      if (response.success) {
        this.allBookmarks = response.data;
        this.renderAllBookmarks();
      } else {
        throw new Error(response.error || 'Failed to load bookmarks');
      }
    } catch (error) {
      console.error('Error loading all bookmarks:', error);
      this.showError('Failed to load bookmarks: ' + error.message);
    }
  }

  renderAllBookmarks(bookmarksToRender = null) {
    const bookmarks = bookmarksToRender || this.allBookmarks;
    
    if (!this.allBookmarksList) return;
    
    if (bookmarks.length === 0) {
      this.allBookmarksList.innerHTML = `
        <div class="empty-state">
          <p>No bookmarks found</p>
          <small>Create bookmarks in your Linkding server first</small>
        </div>
      `;
      return;
    }

    this.allBookmarksList.innerHTML = bookmarks.map(bookmark => {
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
              ${description ? `<div class="bookmark-description-editable">${Utils.truncateText(description, 100)}</div>` : ''}
              ${notes ? `<div class="bookmark-notes-editable">${Utils.truncateText(notes, 100)}</div>` : ''}
              ${tags.length > 0 ? `<div class="bookmark-tags">${tags.map(tag => `<span class="bookmark-tag">${tag}</span>`).join('')}</div>` : ''}
            </div>
            <div class="bookmark-editable-actions">
              <button class="btn btn-icon edit-bookmark-btn" data-bookmark-id="${bookmark.id}" title="Edit bookmark">✏️</button>
              <button class="btn btn-icon delete-bookmark-btn" data-bookmark-id="${bookmark.id}" title="Delete bookmark">🗑️</button>
            </div>
          </div>
        </div>
      `;
    }).join('');
    
    // Bind edit buttons
    this.allBookmarksList.querySelectorAll('.edit-bookmark-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bookmarkId = parseInt(e.target.dataset.bookmarkId);
        this.editBookmark(bookmarkId);
      });
    });
    
    // Bind delete buttons
    this.allBookmarksList.querySelectorAll('.delete-bookmark-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const bookmarkId = parseInt(e.target.dataset.bookmarkId);
        if (confirm('Are you sure you want to delete this bookmark?')) {
          this.deleteBookmark(bookmarkId);
        }
      });
    });
  }

  async editBookmark(bookmarkId) {
    const bookmark = this.allBookmarks.find(b => b.id === bookmarkId);
    if (!bookmark) return;
    
    // Create modal dialog for editing
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;';
    
    const dialog = document.createElement('div');
    dialog.style.cssText = 'background: white; padding: 25px; border-radius: 12px; max-width: 500px; width: 90%; box-shadow: 0 10px 40px rgba(0,0,0,0.2);';
    
    dialog.innerHTML = `
      <h2 style="margin-top: 0;">Edit Bookmark</h2>
      
      <div style="margin: 20px 0;">
        <label for="edit-bookmark-url" style="display: block; margin-bottom: 8px; font-weight: 600;">URL:</label>
        <input type="text" id="edit-bookmark-url" value="${bookmark.url}" style="width: 100%; padding: 12px; border: 2px solid #e1e8ed; border-radius: 6px; font-size: 14px;">
      </div>
      
      <div style="margin: 20px 0;">
        <label for="edit-bookmark-title" style="display: block; margin-bottom: 8px; font-weight: 600;">Title:</label>
        <input type="text" id="edit-bookmark-title" value="${bookmark.title || ''}" style="width: 100%; padding: 12px; border: 2px solid #e1e8ed; border-radius: 6px; font-size: 14px;">
      </div>
      
      <div style="margin: 20px 0;">
        <label for="edit-bookmark-description" style="display: block; margin-bottom: 8px; font-weight: 600;">Description:</label>
        <textarea id="edit-bookmark-description" rows="3" style="width: 100%; padding: 12px; border: 2px solid #e1e8ed; border-radius: 6px; font-size: 14px; resize: vertical;">${bookmark.description || ''}</textarea>
      </div>
      
      <div style="margin: 20px 0;">
        <label style="display: block; margin-bottom: 8px; font-weight: 600;">Tags:</label>
        <div style="border: 2px solid #e1e8ed; border-radius: 6px; padding: 10px; min-height: 60px; background: #f8f9fa;" id="tag-display-${bookmark.id}"></div>
        <div style="margin-top: 8px;">
          <input type="text" id="tag-input-${bookmark.id}" placeholder="Add tags..." autocomplete="off" style="width: 100%; padding: 10px; border: 2px solid #e1e8ed; border-radius: 6px; font-size: 14px;">
          <div class="autocomplete-dropdown" id="autocomplete-${bookmark.id}" style="display: none; margin-top: 4px; border: 1px solid #ddd; border-radius: 4px; max-height: 150px; overflow-y: auto; background: white; box-shadow: 0 2px 8px rgba(0,0,0,0.1);"></div>
        </div>
      </div>
      
      <div style="margin-top: 15px; display: flex; gap: 10px; justify-content: flex-end;">
        <button class="btn btn-secondary" id="cancel-edit-bookmark">Cancel</button>
        <button class="btn btn-primary" id="save-edit-bookmark">Save</button>
      </div>
    `;
    
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    
    // Initialize tag display with existing tags
    const tagDisplay = dialog.querySelector(`#tag-display-${bookmark.id}`);
    const tagInput = dialog.querySelector(`#tag-input-${bookmark.id}`);
    const autocompleteDropdown = dialog.querySelector(`#autocomplete-${bookmark.id}`);
    
    // Render existing tags as chips
    (bookmark.tag_names || []).forEach(tag => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.innerHTML = `${tag}<button class="remove-tag">×</button>`;
      chip.style.cssText = 'display: inline-block; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 4px 10px; border-radius: 12px; font-size: 0.8rem; margin: 4px 4px 4px 0;';
      chip.querySelector('.remove-tag').addEventListener('click', () => chip.remove());
      tagDisplay.appendChild(chip);
    });
    
    // Get all existing tags for autocomplete
    const existingTags = this.getAllExistingTagsForPopup();
    let selectedIndex = -1;
    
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
        `<div class="autocomplete-item" style="padding: 8px 12px; cursor: pointer; border-bottom: 1px solid #eee;">${tag}</div>`
      ).join('');
      
      autocompleteDropdown.style.display = 'block';
      selectedIndex = -1;
      
      autocompleteDropdown.querySelectorAll('.autocomplete-item').forEach((item, idx) => {
        item.addEventListener('click', () => {
          const tag = item.textContent;
          this.addTagToPopup(bookmark.id, tag, tagDisplay, tagInput);
          autocompleteDropdown.style.display = 'none';
          selectedIndex = -1;
        });
        if (idx === 0) {
          item.style.background = '#f0f0f0';
          selectedIndex = 0;
        }
      });
    });
    
    // Handle keyboard navigation
    tagInput.addEventListener('keydown', (e) => {
      const items = autocompleteDropdown.querySelectorAll('.autocomplete-item');
      
      if (items.length === 0) {
        if (e.key === 'Enter' && e.target.value.trim()) {
          const newTag = e.target.value.trim();
          const currentTags = Array.from(tagDisplay.querySelectorAll('.tag-chip')).map(chip => 
            chip.textContent.replace('×', '').trim()
          );
          if (!currentTags.includes(newTag)) {
            this.addTagToPopup(bookmark.id, newTag, tagDisplay, tagInput);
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
            item.style.background = idx === selectedIndex ? '#f0f0f0' : 'transparent';
          });
          break;
          
        case 'ArrowUp':
          e.preventDefault();
          selectedIndex = Math.max(selectedIndex - 1, -1);
          items.forEach((item, idx) => {
            item.style.background = idx === selectedIndex ? '#f0f0f0' : 'transparent';
          });
          break;
          
        case 'Enter':
          e.preventDefault();
          if (selectedIndex >= 0 && items[selectedIndex]) {
            const tag = items[selectedIndex].textContent;
            this.addTagToPopup(bookmark.id, tag, tagDisplay, tagInput);
            autocompleteDropdown.style.display = 'none';
            selectedIndex = -1;
          } else if (e.target.value.trim()) {
            const newTag = e.target.value.trim();
            const currentTags = Array.from(tagDisplay.querySelectorAll('.tag-chip')).map(chip => 
              chip.textContent.replace('×', '').trim()
            );
            if (!currentTags.includes(newTag)) {
              this.addTagToPopup(bookmark.id, newTag, tagDisplay, tagInput);
            }
          }
          break;
          
        case 'Escape':
          autocompleteDropdown.style.display = 'none';
          selectedIndex = -1;
          break;
      }
    });
    
    // Save button
    dialog.querySelector('#save-edit-bookmark').addEventListener('click', async () => {
      const url = dialog.querySelector('#edit-bookmark-url').value.trim();
      const title = dialog.querySelector('#edit-bookmark-title').value.trim();
      const description = dialog.querySelector('#edit-bookmark-description').value.trim();
      const tags = Array.from(tagDisplay.querySelectorAll('.tag-chip')).map(chip => 
        chip.textContent.replace('×', '').trim()
      );
      
      if (!url) {
        alert('URL is required');
        return;
      }
      
      try {
        document.body.removeChild(overlay);
        await this.updateBookmarkDirectly(bookmarkId, {
          url: url,
          title: title,
          description: description,
          tag_names: tags
        });
      } catch (error) {
        console.error('Error updating bookmark:', error);
        alert('Failed to update bookmark: ' + error.message);
      }
    });
    
    // Cancel button
    dialog.querySelector('#cancel-edit-bookmark').addEventListener('click', () => {
      document.body.removeChild(overlay);
    });
    
    // Close on outside click
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        document.body.removeChild(overlay);
      }
    });
  }

  getAllExistingTagsForPopup() {
    // Get all unique tags from all bookmarks
    const allTags = new Set();
    this.allBookmarks.forEach(bookmark => {
      if (bookmark.tag_names) {
        bookmark.tag_names.forEach(tag => allTags.add(tag));
      }
    });
    return Array.from(allTags).sort();
  }

  addTagToPopup(bookmarkId, tag, tagDisplay, tagInput) {
    const currentTags = Array.from(tagDisplay.querySelectorAll('.tag-chip')).map(chip => 
      chip.textContent.replace('×', '').trim()
    );
    
    if (!currentTags.includes(tag)) {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.innerHTML = `${tag}<button class="remove-tag">×</button>`;
      chip.style.cssText = 'display: inline-block; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 4px 10px; border-radius: 12px; font-size: 0.8rem; margin: 4px 4px 4px 0;';
      
      chip.querySelector('.remove-tag').addEventListener('click', () => chip.remove());
      tagDisplay.appendChild(chip);
      tagInput.value = '';
    }
  }

  async updateBookmarkDirectly(bookmarkId, updateData) {
    try {
      const response = await this.sendMessage({
        action: 'updateBookmark',
        bookmarkId: bookmarkId,
        bookmarkData: updateData
      });
      
      if (response.success) {
        // Update local array
        const bookmark = this.allBookmarks.find(b => b.id === bookmarkId);
        if (bookmark) {
          Object.assign(bookmark, updateData);
        }
        this.renderAllBookmarks();
        alert('Bookmark updated successfully');
      } else {
        throw new Error(response.error || 'Failed to update bookmark');
      }
    } catch (error) {
      console.error('Error updating bookmark:', error);
      alert('Failed to update bookmark: ' + error.message);
    }
  }

  async deleteBookmark(bookmarkId) {
    try {
      const response = await this.sendMessage({
        action: 'deleteBookmark',
        bookmarkId: bookmarkId
      });
      
      if (response.success) {
        // Remove from local array
        this.allBookmarks = this.allBookmarks.filter(b => b.id !== bookmarkId);
        this.renderAllBookmarks();
      } else {
        throw new Error(response.error || 'Failed to delete bookmark');
      }
    } catch (error) {
      console.error('Error deleting bookmark:', error);
      alert('Failed to delete bookmark: ' + error.message);
    }
  }
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  new PopupManager();
});
