/**
 * Storage module for LinkTabs extension
 * Handles settings and session state management
 */

class StorageManager {
  constructor() {
    this.STORAGE_KEYS = {
      LINKDING_URL: 'linkding_url',
      API_TOKEN: 'api_token',
      ACTIVE_SESSION: 'active_session',
      TAB_MAPPINGS: 'tab_mappings',
      PREFERENCES: 'preferences'
    };
  }

  /**
   * Get Linkding server settings
   */
  async getSettings() {
    try {
      // Try sync storage first
      let result = await browser.storage.sync.get([
        this.STORAGE_KEYS.LINKDING_URL,
        this.STORAGE_KEYS.API_TOKEN
      ]);
      
      // If sync storage is empty, try local storage as fallback
      if (!result[this.STORAGE_KEYS.LINKDING_URL] && !result[this.STORAGE_KEYS.API_TOKEN]) {
        console.log('No settings in sync storage, checking local storage');
        result = await browser.storage.local.get([
          this.STORAGE_KEYS.LINKDING_URL,
          this.STORAGE_KEYS.API_TOKEN
        ]);
      }
      
      return {
        url: result[this.STORAGE_KEYS.LINKDING_URL] || '',
        token: result[this.STORAGE_KEYS.API_TOKEN] || ''
      };
    } catch (error) {
      console.error('Error getting settings:', error);
      return { url: '', token: '' };
    }
  }

  /**
   * Save Linkding server settings
   */
  async saveSettings(url, token) {
    try {
      // Validate input
      if (!url || !token) {
        throw new Error('URL and token are required');
      }

      // Check if token is too long for sync storage (8KB limit)
      if (token.length > 8000) {
        console.warn('API token is very long, using local storage instead of sync storage');
        // Use local storage for very long tokens
        await browser.storage.local.set({
          [this.STORAGE_KEYS.LINKDING_URL]: url,
          [this.STORAGE_KEYS.API_TOKEN]: token
        });
      } else {
        // Try sync storage first
        await browser.storage.sync.set({
          [this.STORAGE_KEYS.LINKDING_URL]: url,
          [this.STORAGE_KEYS.API_TOKEN]: token
        });
      }
      
      return true;
    } catch (error) {
      console.error('Error saving settings:', error);
      
      // If sync storage fails, try local storage as fallback
      if (error.message.includes('QUOTA_BYTES_PER_ITEM') || 
          error.message.includes('QUOTA_BYTES') ||
          error.message.includes('storage quota')) {
        try {
          console.log('Sync storage quota exceeded, using local storage as fallback');
          await browser.storage.local.set({
            [this.STORAGE_KEYS.LINKDING_URL]: url,
            [this.STORAGE_KEYS.API_TOKEN]: token
          });
          return true;
        } catch (localError) {
          console.error('Local storage also failed:', localError);
          throw new Error(`Storage failed: ${localError.message}`);
        }
      }
      
      throw new Error(`Storage error: ${error.message}`);
    }
  }

  /**
   * Get active session data
   */
  async getActiveSession() {
    try {
      const result = await browser.storage.local.get(this.STORAGE_KEYS.ACTIVE_SESSION);
      return result[this.STORAGE_KEYS.ACTIVE_SESSION] || null;
    } catch (error) {
      console.error('Error getting active session:', error);
      return null;
    }
  }

  /**
   * Set active session data
   */
  async setActiveSession(sessionData) {
    try {
      await browser.storage.local.set({
        [this.STORAGE_KEYS.ACTIVE_SESSION]: sessionData
      });
      return true;
    } catch (error) {
      console.error('Error setting active session:', error);
      return false;
    }
  }

  /**
   * Clear active session
   */
  async clearActiveSession() {
    try {
      await browser.storage.local.remove(this.STORAGE_KEYS.ACTIVE_SESSION);
      await this.clearTabMappings();
      return true;
    } catch (error) {
      console.error('Error clearing active session:', error);
      return false;
    }
  }

  /**
   * Get tab-to-bookmark mappings
   */
  async getTabMappings() {
    try {
      const result = await browser.storage.local.get(this.STORAGE_KEYS.TAB_MAPPINGS);
      return result[this.STORAGE_KEYS.TAB_MAPPINGS] || {};
    } catch (error) {
      console.error('Error getting tab mappings:', error);
      return {};
    }
  }

  /**
   * Set tab-to-bookmark mapping
   */
  async setTabMapping(tabId, bookmarkId) {
    try {
      const mappings = await this.getTabMappings();
      mappings[tabId] = bookmarkId;
      await browser.storage.local.set({
        [this.STORAGE_KEYS.TAB_MAPPINGS]: mappings
      });
      return true;
    } catch (error) {
      console.error('Error setting tab mapping:', error);
      return false;
    }
  }

  /**
   * Remove tab-to-bookmark mapping
   */
  async removeTabMapping(tabId) {
    try {
      const mappings = await this.getTabMappings();
      delete mappings[tabId];
      await browser.storage.local.set({
        [this.STORAGE_KEYS.TAB_MAPPINGS]: mappings
      });
      return true;
    } catch (error) {
      console.error('Error removing tab mapping:', error);
      return false;
    }
  }

  /**
   * Clear all tab mappings
   */
  async clearTabMappings() {
    try {
      await browser.storage.local.remove(this.STORAGE_KEYS.TAB_MAPPINGS);
      return true;
    } catch (error) {
      console.error('Error clearing tab mappings:', error);
      return false;
    }
  }

  /**
   * Get bookmark ID for a tab
   */
  async getBookmarkIdForTab(tabId) {
    const mappings = await this.getTabMappings();
    return mappings[tabId] || null;
  }

  /**
   * Check if settings are configured
   */
  async isConfigured() {
    const settings = await this.getSettings();
    return settings.url && settings.token;
  }

  /**
   * Debug function to check storage status
   */
  async debugStorage() {
    try {
      const syncResult = await browser.storage.sync.get(null);
      const localResult = await browser.storage.local.get(null);
      
      console.log('Sync storage:', syncResult);
      console.log('Local storage:', localResult);
      
      // Check storage quotas
      if (browser.storage.sync.getBytesInUse) {
        const syncBytes = await browser.storage.sync.getBytesInUse();
        const localBytes = await browser.storage.local.getBytesInUse();
        console.log('Sync storage bytes used:', syncBytes);
        console.log('Local storage bytes used:', localBytes);
      }
      
      return {
        sync: syncResult,
        local: localResult
      };
    } catch (error) {
      console.error('Debug storage error:', error);
      return null;
    }
  }

  /**
   * Get user preferences
   */
  async getPreferences() {
    try {
      const result = await browser.storage.sync.get(this.STORAGE_KEYS.PREFERENCES);
      return result[this.STORAGE_KEYS.PREFERENCES] || {
        bundleSortBy: 'name',
        bundleSortOrder: 'asc',
        bookmarkSortBy: 'dateAdded',
        bookmarkSortOrder: 'desc'
      };
    } catch (error) {
      console.error('Error getting preferences:', error);
      return {
        bundleSortBy: 'name',
        bundleSortOrder: 'asc',
        bookmarkSortBy: 'dateAdded',
        bookmarkSortOrder: 'desc'
      };
    }
  }

  /**
   * Save user preferences
   */
  async savePreferences(preferences) {
    try {
      await browser.storage.sync.set({
        [this.STORAGE_KEYS.PREFERENCES]: preferences
      });
      return true;
    } catch (error) {
      console.error('Error saving preferences:', error);
      return false;
    }
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = StorageManager;
} else {
  window.StorageManager = StorageManager;
}
