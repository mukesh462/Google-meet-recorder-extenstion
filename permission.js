const grantBtn = document.getElementById('grantBtn');
const statusMessage = document.getElementById('statusMessage');

async function checkCurrentPermission() {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' });
    if (status.state === 'granted') {
      statusMessage.textContent = 'Microphone permission already granted! You can close this tab.';
      statusMessage.className = 'status success';
      grantBtn.textContent = 'Permission Granted';
      grantBtn.disabled = true;
    }
  } catch (e) {}
}

grantBtn.addEventListener('click', async () => {
  grantBtn.disabled = true;
  statusMessage.textContent = 'Requesting permission...';
  statusMessage.className = 'status';

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());

    statusMessage.textContent = 'Permission granted! You can now close this tab and start recording.';
    statusMessage.className = 'status success';
    grantBtn.textContent = 'Permission Granted';

    setTimeout(() => {
      window.close();
    }, 2000);
  } catch (err) {
    statusMessage.textContent = 'Access denied or failed: ' + err.message;
    statusMessage.className = 'status error';
    grantBtn.disabled = false;
  }
});

checkCurrentPermission();
