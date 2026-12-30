// Shared behaviour of the calculator pages. A page that has content to draw when a section
// opens defines renderSection(sectionId).

function toggleSection(sectionId, button) {
  const section = document.getElementById(sectionId);
  const show = section.style.display !== 'block';
  section.style.display = show ? 'block' : 'none';
  button.classList.toggle('active', show);
  button.setAttribute('aria-expanded', String(show));
  button.textContent = button.textContent.replace(show ? 'Show' : 'Hide', show ? 'Hide' : 'Show');
  if (show && typeof renderSection === 'function') renderSection(sectionId);
}

// Shortcuts for the calculators: value of a field, text or steps of a result
function number(id) {
  return parseFloat(document.getElementById(id).value);
}
function setText(id, text) {
  document.getElementById(id).textContent = text;
}
function setHTML(id, html) {
  document.getElementById(id).innerHTML = html;
}

// Greeks of an option, in the elements named after a prefix, e.g. callDelta
function setGreeks(prefix, option) {
  for (const name of ['Delta', 'Gamma', 'Vega', 'Theta', 'Rho']) {
    setText(prefix + name, option[name.toLowerCase()].toFixed(4));
  }
}

// When a new calculation changes the results, refresh the sections that are already open.
(function () {
  const results = () => [...document.querySelectorAll('.results .price')].map(el => el.textContent).join('|');
  let before = '';
  document.addEventListener('click', event => {
    if (event.target.closest('.calculate-btn')) before = results();
  }, true);
  document.addEventListener('click', event => {
    if (!event.target.closest('.calculate-btn') || typeof renderSection !== 'function') return;
    if (results() === before) return;
    document.querySelectorAll('.toggle-btn[aria-expanded="true"]').forEach(button => {
      renderSection(button.getAttribute('aria-controls'));
    });
  });
})();
