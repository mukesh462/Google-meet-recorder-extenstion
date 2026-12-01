const statusBadge = document.getElementById('statusBadge');
const statusText = document.getElementById('statusText');
const timerDisplay = document.getElementById('timerDisplay');
const permBanner = document.getElementById('permBanner');
const grantMicBtn = document.getElementById('grantMicBtn');
const startBtn = document.getElementById('startBtn');
const activeControls = document.getElementById('activeControls');
const pauseResumeBtn = document.getElementById('pauseResumeBtn');
const pauseResumeText = document.getElementById('pauseResumeText');
const micToggleBtn = document.getElementById('micToggleBtn');
const micToggleText = document.getElementById('micToggleText');
const stopBtn = document.getElementById('stopBtn');
const messageBox = document.getElementById('messageBox');

let currentState = {
  status: 'idle',
  startTime: null,
  pausedAt: null,
  totalPausedDuration: 0,
  tabId: null,
  isMicMuted: false
};

let timerInterval = null;

function formatDigits(n) {
  return String(n).padStart(2, '0');
}

function formatElapsed(ms) {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSecs / 3600);
  const minutes = Math.floor((totalSecs % 3600) / 60);
  const seconds = totalSecs % 60;
  return `${formatDigits(hours)}:${formatDigits(minutes)}:${formatDigits(seconds)}`;
}

function updateTimer() {
  if (currentState.status === 'recording') {
    const elapsed = Date.now() - currentState.startTime - currentState.totalPausedDuration;
    timerDisplay.textContent = formatElapsed(elapsed);
  } else if (currentState.status === 'paused') {
    const elapsed = currentState.pausedAt - currentState.startTime - currentState.totalPausedDuration;
    timerDisplay.textContent = formatElapsed(elapsed);
  } else {
    timerDisplay.textContent = '00:00:00';
  }
}

function startTimerLoop() {
  if (timerInterval) clearInterval(timerInterval);
  updateTimer();
  timerInterval = setInterval(updateTimer, 250);
}

function stopTimerLoop() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function setMessage(msg, isError = false) {
  messageBox.textContent = msg;
  messageBox.className = isError ? 'message error' : 'message';
}

function renderUI() {
  statusBadge.className = `status-badge ${currentState.status}`;
  statusText.textContent = currentState.status.charAt(0).toUpperCase() + currentState.status.slice(1);

  if (currentState.status === 'idle') {
    stopTimerLoop();
    timerDisplay.textContent = '00:00:00';
    startBtn.classList.remove('hidden');
    startBtn.disabled = false;
    activeControls.classList.add('hidden');
  } else {
    startBtn.classList.add('hidden');
    activeControls.classList.remove('hidden');

    if (currentState.status === 'recording') {
      pauseResumeText.textContent = 'Pause';
      pauseResumeBtn.className = 'btn btn-warning';
      startTimerLoop();
    } else if (currentState.status === 'paused') {
      pauseResumeText.textContent = 'Resume';
      pauseResumeBtn.className = 'btn btn-primary';
      stopTimerLoop();
      updateTimer();
    }

    if (currentState.isMicMuted) {
      micToggleText.textContent = 'Unmute Mic';
      micToggleBtn.className = 'btn btn-muted';
    } else {
      micToggleText.textContent = 'Mute Mic';
      micToggleBtn.className = 'btn btn-secondary';
    }
  }
}

async function checkPermission() {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' });
    if (status.state === 'granted') {
      permBanner.classList.add('hidden');
    } else {
      permBanner.classList.remove('hidden');
    }
  } catch (e) {
    permBanner.classList.remove('hidden');
  }
}

grantMicBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
});

startBtn.addEventListener('click', async () => {
  setMessage('');
  startBtn.disabled = true;

  try {
    const micStatus = await navigator.permissions.query({ name: 'microphone' });
    if (micStatus.state !== 'granted') {
      chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
      setMessage('Grant mic permission in the opened tab first', true);
      startBtn.disabled = false;
      return;
    }
  } catch (e) {}

  chrome.runtime.sendMessage({ type: 'START_RECORDING' }, (response) => {
    if (chrome.runtime.lastError) {
      setMessage(chrome.runtime.lastError.message, true);
      startBtn.disabled = false;
      return;
    }

    if (response && response.success) {
      syncState();
    } else {
      setMessage(response?.error || 'Failed to start recording', true);
      startBtn.disabled = false;
    }
  });
});

pauseResumeBtn.addEventListener('click', () => {
  setMessage('');
  if (currentState.status === 'recording') {
    chrome.runtime.sendMessage({ type: 'PAUSE_RECORDING' }, (response) => {
      if (response && response.success) syncState();
    });
  } else if (currentState.status === 'paused') {
    chrome.runtime.sendMessage({ type: 'RESUME_RECORDING' }, (response) => {
      if (response && response.success) syncState();
    });
  }
});

micToggleBtn.addEventListener('click', () => {
  const nextMuted = !currentState.isMicMuted;
  chrome.runtime.sendMessage({ type: 'TOGGLE_MIC', muted: nextMuted }, (response) => {
    if (response && response.success) {
      currentState.isMicMuted = nextMuted;
      renderUI();
    }
  });
});

stopBtn.addEventListener('click', () => {
  setMessage('Finalizing and saving file...');
  stopBtn.disabled = true;
  pauseResumeBtn.disabled = true;
  micToggleBtn.disabled = true;

  chrome.runtime.sendMessage({ type: 'STOP_RECORDING' }, (response) => {
    if (response && response.success) {
      setTimeout(() => {
        syncState();
        stopBtn.disabled = false;
        pauseResumeBtn.disabled = false;
        micToggleBtn.disabled = false;
        setMessage('Recording saved to Downloads');
      }, 1000);
    } else {
      setMessage('Error stopping recording', true);
      stopBtn.disabled = false;
      pauseResumeBtn.disabled = false;
      micToggleBtn.disabled = false;
    }
  });
});

function syncState() {
  chrome.runtime.sendMessage({ type: 'GET_STATE' }, (response) => {
    if (response && response.state) {
      currentState = response.state;
      renderUI();
    }
  });
}

checkPermission();
syncState();
