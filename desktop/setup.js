const server = document.querySelector('#server');
const status = document.querySelector('#status');
const button = document.querySelector('button');

async function loadSettings() {
  try {
    const settings = await window.songarrSetup.read();
    server.value = settings.url;
    status.textContent = settings.message;
  } catch {
    status.textContent = 'Could not load the saved server address.';
  }
}

document.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = '';
  try {
    await window.songarrSetup.connect(server.value);
  } catch (error) {
    status.textContent = error.message.replace(/^.*Error: /, '');
    button.disabled = false;
  }
});

void loadSettings();
