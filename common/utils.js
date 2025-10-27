/**
 * Utility functions for LinkTabs extension
 */

class Utils {
  /**
   * Debounce function to limit API calls
   */
  static debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  /**
   * Show notification to user
   */
  static async showNotification(title, message, type = 'basic') {
    try {
      await browser.notifications.create({
        type: type,
        iconUrl: 'icons/icon-48.png',
        title: title,
        message: message
      });
    } catch (error) {
      console.error('Error showing notification:', error);
    }
  }

  /**
   * Format date for display
   */
  static formatDate(dateString) {
    const date = new Date(dateString);
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString();
  }

  /**
   * Truncate text to specified length
   */
  static truncateText(text, maxLength = 50) {
    if (!text) return '';
    return text.length > maxLength ? text.substring(0, maxLength) + '...' : text;
  }

  /**
   * Validate URL format
   */
  static isValidUrl(string) {
    try {
      new URL(string);
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Get domain from URL
   */
  static getDomain(url) {
    try {
      return new URL(url).hostname;
    } catch (_) {
      return url;
    }
  }

  /**
   * Create a unique ID
   */
  static generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2);
  }

  /**
   * Sleep function for delays
   */
  static sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Check if tab URL is valid for bookmarking
   */
  static isValidTabUrl(url) {
    if (!url) return false;
    
    // Skip internal Firefox pages
    const invalidProtocols = ['about:', 'moz-extension:', 'chrome:', 'chrome-extension:'];
    return !invalidProtocols.some(protocol => url.startsWith(protocol));
  }

  /**
   * Extract title from URL if no title provided
   */
  static extractTitleFromUrl(url) {
    try {
      const urlObj = new URL(url);
      return urlObj.hostname.replace('www.', '');
    } catch (_) {
      return url;
    }
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = Utils;
} else {
  window.Utils = Utils;
}
