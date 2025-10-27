/**
 * API client for Linkding server communication
 * Handles authentication and all API endpoints
 */

class LinkdingAPI {
  constructor() {
    this.baseUrl = '';
    this.token = '';
    this.storage = new StorageManager();
  }

  /**
   * Initialize API client with stored settings
   */
  async initialize() {
    const settings = await this.storage.getSettings();
    this.baseUrl = settings.url;
    this.token = settings.token;
    return this.isConfigured();
  }

  /**
   * Check if API is properly configured
   */
  isConfigured() {
    return this.baseUrl && this.token;
  }

  /**
   * Make authenticated HTTP request
   */
  async request(endpoint, options = {}) {
    if (!this.isConfigured()) {
      throw new Error('API not configured. Please set URL and token in options.');
    }

    const url = `${this.baseUrl.replace(/\/$/, '')}${endpoint}`;
    const headers = {
      'Authorization': `Token ${this.token}`,
      'Content-Type': 'application/json',
      ...options.headers
    };

    try {
      const response = await fetch(url, {
        ...options,
        headers
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('Invalid API token. Please check your token in options.');
        } else if (response.status === 404) {
          throw new Error('Linkding server not found. Please check your URL in options.');
        } else {
          throw new Error(`API request failed: ${response.status} ${response.statusText}`);
        }
      }

      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        return await response.json();
      }
      return response;
    } catch (error) {
      if (error.name === 'TypeError' && error.message.includes('fetch')) {
        throw new Error('Network error. Please check your internet connection and Linkding server URL.');
      }
      throw error;
    }
  }

  /**
   * Test connection to Linkding server
   */
  async testConnection() {
    try {
      await this.request('/api/user/profile/');
      return { success: true, message: 'Connection successful!' };
    } catch (error) {
      return { success: false, message: error.message };
    }
  }

  /**
   * Get all bundles
   */
  async getBundles() {
    const response = await this.request('/api/bundles/');
    return response.results || [];
  }

  /**
   * Create a new bundle using the Linkding API
   * https://linkding.link/api/#bundles
   */
  async createBundle(bundleData) {
    try {
      const payload = {
        name: bundleData.name,
        search: bundleData.search || '',
        any_tags: bundleData.tag || '',
        all_tags: '',
        excluded_tags: '',
        order: 0
      };
      
      return await this.request('/api/bundles/', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    } catch (error) {
      console.error('Error creating bundle:', error);
      throw error;
    }
  }

  /**
   * Update a bundle
   * https://linkding.link/api/#bundles
   */
  async updateBundle(bundleId, bundleData) {
    try {
      return await this.request(`/api/bundles/${bundleId}/`, {
        method: 'PATCH',
        body: JSON.stringify(bundleData)
      });
    } catch (error) {
      console.error('Error updating bundle:', error);
      throw error;
    }
  }

  /**
   * Delete a bundle
   * https://linkding.link/api/#bundles
   */
  async deleteBundle(bundleId) {
    try {
      return await this.request(`/api/bundles/${bundleId}/`, {
        method: 'DELETE'
      });
    } catch (error) {
      console.error('Error deleting bundle:', error);
      throw error;
    }
  }

  /**
   * Get bookmarks for a specific bundle
   */
  async getBookmarksForBundle(bundleId) {
    try {
      // Use the bundle parameter approach
      const response = await this.request(`/api/bookmarks/?bundle=${bundleId}`);
      const bundleBookmarks = response.results || [];
      console.log(`Found ${bundleBookmarks.length} bookmarks for bundle ${bundleId}`);
      return bundleBookmarks;
    } catch (error) {
      console.error('Error getting bookmarks for bundle:', error);
      return [];
    }
  }

  /**
   * Get all bookmarks
   */
  async getAllBookmarks() {
    const response = await this.request('/api/bookmarks/');
    return response.results || [];
  }

  /**
   * Create a new bookmark
   */
  async createBookmark(bookmarkData) {
    return await this.request('/api/bookmarks/', {
      method: 'POST',
      body: JSON.stringify(bookmarkData)
    });
  }

  /**
   * Update a bookmark
   */
  async updateBookmark(bookmarkId, bookmarkData) {
    // PATCH only updates provided fields, preserving existing tags and metadata
    console.log(`Updating bookmark ${bookmarkId} with fields: ${Object.keys(bookmarkData).join(', ')}`);
    return await this.request(`/api/bookmarks/${bookmarkId}/`, {
      method: 'PATCH',
      body: JSON.stringify(bookmarkData)
    });
  }

  /**
   * Delete a bookmark
   */
  async deleteBookmark(bookmarkId) {
    return await this.request(`/api/bookmarks/${bookmarkId}/`, {
      method: 'DELETE'
    });
  }

  /**
   * Check if a URL is already bookmarked
   */
  async checkBookmark(url) {
    const encodedUrl = encodeURIComponent(url);
    return await this.request(`/api/bookmarks/check/?url=${encodedUrl}`);
  }

  /**
   * Create bookmark for a tab
   */
  async createBookmarkForTab(tab, bundleId) {
    const bookmarkData = {
      url: tab.url,
      title: tab.title || Utils.extractTitleFromUrl(tab.url),
      description: '',
      notes: '',
      is_archived: false,
      unread: false,
      shared: false,
      tag_names: []
    };

    // If bundleId is provided, add only the bundle's existing tags
    if (bundleId) {
      try {
        const bundles = await this.getBundles();
        const bundle = bundles.find(b => b.id === bundleId);
        if (bundle && bundle.any_tags) {
          // Only add the bundle's actual tags, not artificial bundle-{id} tags
          bookmarkData.tag_names = bundle.any_tags.split(' ').filter(tag => tag.trim());
          console.log(`Adding bookmark with bundle tags: ${bookmarkData.tag_names.join(', ')}`);
        }
      } catch (error) {
        console.warn('Could not get bundle info for tagging:', error);
      }
    }

    return await this.createBookmark(bookmarkData);
  }

  /**
   * Get user profile/preferences
   */
  async getUserProfile() {
    return await this.request('/api/user/profile/');
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = LinkdingAPI;
} else {
  window.LinkdingAPI = LinkdingAPI;
}
