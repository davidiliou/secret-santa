const input = document.querySelector('#file');
const name = document.querySelector('#file-name');

if (input && name) {
  input.addEventListener('change', () => {
    name.textContent = input.files?.[0]?.name || 'Aucun fichier choisi';
  });
}
