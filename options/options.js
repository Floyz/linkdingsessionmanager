/**
 * Options page JavaScript for LinkTabs extension
 */

class OptionsManager {
  constructor() {
    this.storage = new StorageManager();
    this.api = new LinkdingAPI();
    this.initializeElements();
    this.bindEvents();
    this.loadSettings();
  }

  initializeElements() {
    this.form = document.getElementById('settingsForm');
    this.urlInput = document.getElementById('linkdingUrl');
    this.tokenInput = document.getElementById('apiToken');
    this.toggleBtn = document.getElementById('toggleToken');
    this.testBtn = document.getElementById('testConnection');
    this.debugBtn = document.getElementById('debugStorage');
    this.saveBtn = this.form.querySelector('button[type="submit"]');
    this.statusDiv = document.getElementById('connectionStatus');
    this.statusIcon = this.statusDiv.querySelector('.status-icon');
    this.statusText = this.statusDiv.querySelector('.status-text');
    this.helpLink = document.getElementById('helpLink');

    // Preferences form elements
    this.preferencesForm = document.getElementById('preferencesForm');
    this.bundleSortBy = document.getElementById('bundleSortBy');
    this.bundleSortOrder = document.getElementById('bundleSortOrder');
    this.bookmarkSortBy = document.getElementById('bookmarkSortBy');
    this.bookmarkSortOrder = document.getElementById('bookmarkSortOrder');
    this.savePreferencesBtn = document.getElementById('savePreferences');
  }

  bindEvents() {
    this.form.addEventListener('submit', (e) => this.handleSave(e));
    this.testBtn.addEventListener('click', () => this.testConnection());
    this.debugBtn.addEventListener('click', () => this.debugStorage());
    this.toggleBtn.addEventListener('click', () => this.toggleTokenVisibility());
    this.helpLink.addEventListener('click', (e) => this.showHelp(e));
    this.savePreferencesBtn.addEventListener('click', () => this.handleSavePreferences());
    
    // Auto-save on input change (with debounce)
    const debouncedSave = Utils.debounce(() => this.autoSave(), 1000);
    this.urlInput.addEventListener('input', debouncedSave);
    this.tokenInput.addEventListener('input', debouncedSave);
  }

  async loadSettings() {
    try {
      const settings = await this.storage.getSettings();
      this.urlInput.value = settings.url || '';
      this.tokenInput.value = settings.token || '';
      
      if (settings.url && settings.token) {
        this.showStatus('Settings loaded', 'success');
      }

      // Load preferences
      await this.loadPreferences();
    } catch (error) {
      console.error('Error loading settings:', error);
      this.showStatus('Error loading settings', 'error');
    }
  }

  async loadPreferences() {
    try {
      const preferences = await this.storage.getPreferences();
      
      // Load bundle preferences
      this.bundleSortBy.value = preferences.bundleSortBy || 'name';
      this.bundleSortOrder.value = preferences.bundleSortOrder || 'asc';
      
      // Load bookmark preferences
      this.bookmarkSortBy.value = preferences.bookmarkSortBy || 'dateAdded';
      this.bookmarkSortOrder.value = preferences.bookmarkSortOrder || 'desc';
    } catch (error) {
      console.error('Error loading preferences:', error);
    }
  }

  async handleSavePreferences() {
    try {
      const preferences = {
        bundleSortBy: this.bundleSortBy.value,
        bundleSortOrder: this.bundleSortOrder.value,
        bookmarkSortBy: this.bookmarkSortBy.value,
        bookmarkSortOrder: this.bookmarkSortOrder.value
      };

      const success = await this.storage.savePreferences(preferences);
      
      if (success) {
        this.showStatus('Preferences saved successfully!', 'success');
        
        // Send message to refresh sidebar and popup
        try {
          await browser.runtime.sendMessage({ action: 'preferencesUpdated' });
        } catch (err) {
          console.error('Error sending refresh message:', err);
        }
      } else {
        this.showStatus('Error saving preferences', 'error');
      }
    } catch (error) {
      console.error('Error saving preferences:', error);
      this.showStatus('Error: ' + error.message, 'error');
    }
  }

  async handleSave(e) {
    e.preventDefault();
    
    const url = this.urlInput.value.trim();
    const token = this.tokenInput.value.trim();

    if (!url || !token) {
      this.showStatus('Please fill in all fields', 'error');
      return;
    }

    if (!Utils.isValidUrl(url)) {
      this.showStatus('Please enter a valid URL', 'error');
      return;
    }

    this.saveBtn.disabled = true;
    this.saveBtn.textContent = 'Saving...';

    try {
      const success = await this.storage.saveSettings(url, token);
      if (success) {
        this.showStatus('Settings saved successfully!', 'success');
        await Utils.showNotification('LinkTabs', 'Settings saved successfully!');
      } else {
        this.showStatus('Error saving settings', 'error');
      }
    } catch (error) {
      console.error('Error saving settings:', error);
      
      // Provide more specific error messages
      let errorMessage = 'Error saving settings';
      if (error.message.includes('QUOTA_BYTES')) {
        errorMessage = 'Settings too large for storage. Please check your API token length.';
      } else if (error.message.includes('storage quota')) {
        errorMessage = 'Storage quota exceeded. Please try again later.';
      } else if (error.message.includes('Storage failed')) {
        errorMessage = 'Storage system error. Please try again.';
      } else if (error.message.includes('URL and token are required')) {
        errorMessage = 'Please fill in all fields';
      } else {
        errorMessage = `Error: ${error.message}`;
      }
      
      this.showStatus(errorMessage, 'error');
    } finally {
      this.saveBtn.disabled = false;
      this.saveBtn.textContent = 'Save Settings';
    }
  }

  async autoSave() {
    const url = this.urlInput.value.trim();
    const token = this.tokenInput.value.trim();

    if (url && token && Utils.isValidUrl(url)) {
      try {
        await this.storage.saveSettings(url, token);
      } catch (error) {
        console.error('Auto-save error:', error);
      }
    }
  }

  async testConnection() {
    const url = this.urlInput.value.trim();
    const token = this.tokenInput.value.trim();

    if (!url || !token) {
      this.showStatus('Please enter URL and token first', 'error');
      return;
    }

    if (!Utils.isValidUrl(url)) {
      this.showStatus('Please enter a valid URL', 'error');
      return;
    }

    this.testBtn.disabled = true;
    this.testBtn.textContent = 'Testing...';
    this.showStatus('Testing connection...', 'info');

    try {
      // Temporarily set API credentials for testing
      this.api.baseUrl = url;
      this.api.token = token;
      
      const result = await this.api.testConnection();
      
      if (result.success) {
        this.showStatus(result.message, 'success');
        await Utils.showNotification('LinkTabs', 'Connection test successful!');
      } else {
        this.showStatus(result.message, 'error');
      }
    } catch (error) {
      console.error('Connection test error:', error);
      this.showStatus('Connection test failed: ' + error.message, 'error');
    } finally {
      this.testBtn.disabled = false;
      this.testBtn.textContent = 'Test Connection';
    }
  }

  toggleTokenVisibility() {
    const isPassword = this.tokenInput.type === 'password';
    this.tokenInput.type = isPassword ? 'text' : 'password';
    this.toggleBtn.textContent = isPassword ? 'Hide' : 'Show';
  }

  showHelp(e) {
    e.preventDefault();
    
    const helpText = `
To find your API token:
1. Open your Linkding server in a web browser
2. Log in to your account
3. Go to Settings (usually in the top menu)
4. Look for "API Token" section
5. Copy the token and paste it here

The API token allows LinkTabs to communicate with your Linkding server securely.
    `;
    
    alert(helpText);
  }

  async debugStorage() {
    try {
      this.debugBtn.disabled = true;
      this.debugBtn.textContent = 'Debugging...';
      
      const debugInfo = await this.storage.debugStorage();
      
      if (debugInfo) {
        const message = `Storage Debug Info:
        
Sync Storage: ${Object.keys(debugInfo.sync).length} items
Local Storage: ${Object.keys(debugInfo.local).length} items

Check browser console for detailed information.`;
        
        this.showStatus('Debug info logged to console', 'info');
        alert(message);
      } else {
        this.showStatus('Debug failed - check console', 'error');
      }
    } catch (error) {
      console.error('Debug storage error:', error);
      this.showStatus('Debug error: ' + error.message, 'error');
    } finally {
      this.debugBtn.disabled = false;
      this.debugBtn.textContent = 'Debug Storage';
    }
  }

  showStatus(message, type) {
    this.statusText.textContent = message;
    this.statusDiv.className = `status-message ${type}`;
    
    // Update icon based on type
    const icons = {
      success: '✓',
      error: '✗',
      info: 'ℹ'
    };
    this.statusIcon.textContent = icons[type] || 'ℹ';
    
    // Auto-hide success messages after 3 seconds
    if (type === 'success') {
      setTimeout(() => {
        this.statusDiv.classList.add('hidden');
      }, 3000);
    } else {
      this.statusDiv.classList.remove('hidden');
    }
  }
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  new OptionsManager();
});
