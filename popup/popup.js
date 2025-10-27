/**
 * Popup UI JavaScript for LinkTabs extension
 */

class PopupManager {
  constructor() {
    this.storage = new StorageManager();
    this.api = new LinkdingAPI();
    this.bundles = [];
    this.sessionStatus = null;
    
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
    
    // Session status
    this.sessionStatus = document.getElementById('sessionStatus');
    this.statusIndicator = document.getElementById('statusIndicator');
    this.statusText = document.getElementById('statusText');
    
    // Buttons
    this.endSessionBtn = document.getElementById('endSessionBtn');
    this.refreshBtn = document.getElementById('refreshBtn');
    this.openOptions = document.getElementById('openOptions');
    this.openSettingsBtn = document.getElementById('openSettings');
    this.openSidebar = document.getElementById('openSidebar');
    this.retryBtn = document.getElementById('retryBtn');
    
    // Content
    this.bundlesList = document.getElementById('bundlesList');
    this.errorMessage = document.getElementById('errorMessage');
  }

  bindEvents() {
    this.refreshBtn.addEventListener('click', () => this.loadBundles());
    this.endSessionBtn.addEventListener('click', () => this.endSession());
    this.openOptions.addEventListener('click', () => this.openOptionsPage());
    this.openSettingsBtn.addEventListener('click', () => this.openOptionsPage());
    this.openSidebar.addEventListener('click', () => this.openSidebarPanel());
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

  updateSessionStatus(status) {
    this.sessionStatus = status;
    
    if (status.isActive) {
      this.statusIndicator.textContent = '🟢';
      this.statusIndicator.className = 'status-indicator active';
      this.statusText.textContent = `Active: ${status.bundleName}`;
      this.endSessionBtn.classList.remove('hidden');
    } else {
      this.statusIndicator.textContent = '⚪';
      this.statusIndicator.className = 'status-indicator inactive';
      this.statusText.textContent = 'No active session';
      this.endSessionBtn.classList.add('hidden');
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
      
      return `
        <div class="bundle-item ${isActive ? 'active' : ''} ${isDisabled ? 'disabled' : ''}">
          <div class="bundle-info">
            <h3 class="bundle-name">${Utils.truncateText(bundle.name, 30)}</h3>
            <p class="bundle-description">${Utils.truncateText(bundle.search || 'No search terms', 40)}</p>
            <div class="bundle-tags">
              ${bundle.any_tags ? bundle.any_tags.split(' ').map(tag => 
                `<span class="tag">${tag}</span>`
              ).join('') : ''}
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
          </div>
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
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  new PopupManager();
});
