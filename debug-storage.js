// Test script to debug LinkTabs storage issues
// Run this in the browser console on the options page

async function testStorage() {
  console.log('=== LinkTabs Storage Test ===');
  
  try {
    // Test basic storage access
    console.log('Testing browser.storage.sync...');
    const syncTest = await browser.storage.sync.get(null);
    console.log('Sync storage accessible:', Object.keys(syncTest));
    
    console.log('Testing browser.storage.local...');
    const localTest = await browser.storage.local.get(null);
    console.log('Local storage accessible:', Object.keys(localTest));
    
    // Test storage quotas
    if (browser.storage.sync.getBytesInUse) {
      const syncBytes = await browser.storage.sync.getBytesInUse();
      const localBytes = await browser.storage.local.getBytesInUse();
      console.log('Sync storage bytes used:', syncBytes);
      console.log('Local storage bytes used:', localBytes);
    }
    
    // Test saving a small item
    console.log('Testing save operation...');
    await browser.storage.sync.set({ test_key: 'test_value' });
    console.log('Save test successful');
    
    // Clean up test
    await browser.storage.sync.remove('test_key');
    console.log('Cleanup successful');
    
    console.log('=== Storage test completed successfully ===');
    
  } catch (error) {
    console.error('Storage test failed:', error);
    console.error('Error details:', {
      name: error.name,
      message: error.message,
      stack: error.stack
    });
  }
}

// Run the test
testStorage();
