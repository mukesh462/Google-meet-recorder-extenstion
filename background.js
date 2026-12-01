let recordingState = {
  status: 'idle',
  startTime: null,
  pausedAt: null,
  totalPausedDuration: 0,
  tabId: null,
  isMicMuted: false
};

async function getStoredState() {
  const data = await chrome.storage.local.get('recordingState');
  if (data.recordingState) {
    recordingState = data.recordingState;
  }
  const hasDoc = await hasOffscreenDocument();
  if (!hasDoc && recordingState.status !== 'idle') {
    resetState();
  }
  updateBadge();
  return recordingState;
}

async function saveState() {
  await chrome.storage.local.set({ recordingState });
  updateBadge();
}

function updateBadge() {
  if (recordingState.status === 'recording') {
    chrome.action.setBadgeText({ text: 'REC' });
    chrome.action.setBadgeBackgroundColor({ color: '#E53E3E' });
  } else if (recordingState.status === 'paused') {
    chrome.action.setBadgeText({ text: 'PAUSE' });
    chrome.action.setBadgeBackgroundColor({ color: '#DD6B20' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

function resetState() {
  recordingState = {
    status: 'idle',
    startTime: null,
    pausedAt: null,
    totalPausedDuration: 0,
    tabId: null,
    isMicMuted: false
  };
  chrome.storage.local.set({ recordingState });
  updateBadge();
}

async function hasOffscreenDocument() {
  if ('hasDocument' in chrome.offscreen) {
    return await chrome.offscreen.hasDocument();
  }
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT']
  });
  return contexts.length > 0;
}

async function ensureOffscreenDocument() {
  const exists = await hasOffscreenDocument();
  if (!exists) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['USER_MEDIA', 'DISPLAY_MEDIA'],
      justification: 'Recording tab video and audio locally'
    });
  }
}

async function closeOffscreenDocument() {
  const exists = await hasOffscreenDocument();
  if (exists) {
    await chrome.offscreen.closeDocument();
  }
}

async function startRecording() {
  if (recordingState.status !== 'idle') {
    throw new Error('Recording already in progress');
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) {
    throw new Error('No active tab found to record');
  }

  if (tab.url && (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') || tab.url.startsWith('edge://') || tab.url.startsWith('about:'))) {
    throw new Error('Cannot record internal browser pages. Switch to a standard web page or meeting tab.');
  }

  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  await ensureOffscreenDocument();

  const response = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'START_RECORDING',
    streamId,
    tabId: tab.id
  });

  if (!response || !response.success) {
    await closeOffscreenDocument();
    throw new Error(response?.error || 'Failed to initialize recording');
  }

  recordingState = {
    status: 'recording',
    startTime: Date.now(),
    pausedAt: null,
    totalPausedDuration: 0,
    tabId: tab.id,
    isMicMuted: false
  };
  await saveState();
}

async function pauseRecording() {
  if (recordingState.status !== 'recording') return;

  await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'PAUSE_RECORDING'
  });

  recordingState.status = 'paused';
  recordingState.pausedAt = Date.now();
  await saveState();
}

async function resumeRecording() {
  if (recordingState.status !== 'paused') return;

  await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'RESUME_RECORDING'
  });

  if (recordingState.pausedAt) {
    recordingState.totalPausedDuration += Date.now() - recordingState.pausedAt;
  }
  recordingState.pausedAt = null;
  recordingState.status = 'recording';
  await saveState();
}

async function stopRecording() {
  if (recordingState.status === 'idle') return;

  const exists = await hasOffscreenDocument();
  if (exists) {
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'STOP_RECORDING'
    });
  } else {
    resetState();
  }
}

async function toggleMic(muted) {
  if (recordingState.status === 'idle') return;

  recordingState.isMicMuted = muted;
  await saveState();

  const exists = await hasOffscreenDocument();
  if (exists) {
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'TOGGLE_MIC',
      muted
    });
  }
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (recordingState.status !== 'idle' && recordingState.tabId === tabId) {
    await stopRecording();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.target === 'offscreen') return false;

  if (message.type === 'GET_STATE') {
    getStoredState().then((state) => sendResponse({ state }));
    return true;
  }

  if (message.type === 'START_RECORDING') {
    startRecording()
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'PAUSE_RECORDING') {
    pauseRecording()
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'RESUME_RECORDING') {
    resumeRecording()
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'STOP_RECORDING') {
    stopRecording()
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'TOGGLE_MIC') {
    toggleMic(message.muted)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'SAVE_RECORDING') {
    const { url, filename } = message;
    chrome.downloads.download(
      {
        url,
        filename,
        saveAs: false
      },
      (downloadId) => {
        if (chrome.runtime.lastError || !downloadId) {
          finalizeDownload(url);
          return;
        }

        const handleDownloadChanged = (delta) => {
          if (delta.id === downloadId && delta.state && delta.state.current !== 'in_progress') {
            chrome.downloads.onChanged.removeListener(handleDownloadChanged);
            finalizeDownload(url);
          }
        };

        chrome.downloads.onChanged.addListener(handleDownloadChanged);
      }
    );
    sendResponse({ success: true });
    return true;
  }

  return false;
});

async function finalizeDownload(url) {
  try {
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'CLEANUP_URL',
      url
    });
  } catch (e) {}

  await closeOffscreenDocument();
  resetState();
}

getStoredState();
