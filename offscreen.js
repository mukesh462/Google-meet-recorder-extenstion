let mediaRecorder = null;
let recordedChunks = [];
let tabStream = null;
let micStream = null;
let audioCtx = null;
let micGain = null;
let isStopping = false;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.target !== 'offscreen') return false;

  if (message.type === 'START_RECORDING') {
    startCapture(message.streamId)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'PAUSE_RECORDING') {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.pause();
    }
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'RESUME_RECORDING') {
    if (mediaRecorder && mediaRecorder.state === 'paused') {
      mediaRecorder.resume();
    }
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'STOP_RECORDING') {
    stopCapture();
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'TOGGLE_MIC') {
    setMicMuted(message.muted);
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'CLEANUP_URL') {
    if (message.url) {
      URL.revokeObjectURL(message.url);
    }
    sendResponse({ success: true });
    return true;
  }

  return false;
});

async function startCapture(streamId) {
  isStopping = false;
  recordedChunks = [];

  tabStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId
      }
    },
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
        maxWidth: 1920,
        maxHeight: 1080,
        maxFrameRate: 30
      }
    }
  });

  audioCtx = new AudioContext();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  const destination = audioCtx.createMediaStreamDestination();

  const tabAudioTracks = tabStream.getAudioTracks();
  if (tabAudioTracks.length > 0) {
    const tabSource = audioCtx.createMediaStreamSource(new MediaStream(tabAudioTracks));
    tabSource.connect(destination);
    tabSource.connect(audioCtx.destination);
  }

  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });

    const micSource = audioCtx.createMediaStreamSource(micStream);
    micGain = audioCtx.createGain();
    micGain.gain.setValueAtTime(1.0, audioCtx.currentTime);
    micSource.connect(micGain);
    micGain.connect(destination);
  } catch (e) {
    micStream = null;
    micGain = null;
  }

  const videoTrack = tabStream.getVideoTracks()[0];
  videoTrack.onended = () => {
    stopCapture();
  };

  const outputTracks = [videoTrack, ...destination.stream.getAudioTracks()];
  const combinedStream = new MediaStream(outputTracks);

  let selectedMimeType = 'video/webm;codecs=vp9,opus';
  if (!MediaRecorder.isTypeSupported(selectedMimeType)) {
    selectedMimeType = 'video/webm;codecs=vp8,opus';
    if (!MediaRecorder.isTypeSupported(selectedMimeType)) {
      selectedMimeType = 'video/webm';
    }
  }

  mediaRecorder = new MediaRecorder(combinedStream, {
    mimeType: selectedMimeType,
    videoBitsPerSecond: 3000000
  });

  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      recordedChunks.push(event.data);
    }
  };

  mediaRecorder.onstop = () => {
    const blob = new Blob(recordedChunks, { type: selectedMimeType });
    const url = URL.createObjectURL(blob);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const filename = `meeting-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}.webm`;

    chrome.runtime.sendMessage({
      target: 'background',
      type: 'SAVE_RECORDING',
      url,
      filename
    });

    cleanupAudio();
  };

  mediaRecorder.start(1000);
}

function setMicMuted(muted) {
  if (micGain && audioCtx) {
    micGain.gain.setValueAtTime(muted ? 0 : 1, audioCtx.currentTime);
  }
  if (micStream) {
    micStream.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }
}

function stopCapture() {
  if (isStopping) return;
  isStopping = true;

  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  } else {
    cleanupAudio();
  }

  if (tabStream) {
    tabStream.getTracks().forEach((track) => track.stop());
    tabStream = null;
  }

  if (micStream) {
    micStream.getTracks().forEach((track) => track.stop());
    micStream = null;
  }
}

function cleanupAudio() {
  if (audioCtx && audioCtx.state !== 'closed') {
    audioCtx.close();
    audioCtx = null;
  }
  micGain = null;
}
