// Shows the shop's public contact email (CONTACT_EMAIL on the server) where the pages mention contact.
(function () {
  var email = window.CONTACT_EMAIL;
  document.querySelectorAll('[data-contact]').forEach(function (el) {
    if (!email) return;
    var a = document.createElement('a');
    a.href = 'mailto:' + email;
    a.textContent = email;
    el.textContent = el.getAttribute('data-contact') + ' ';
    el.appendChild(a);
  });
})();
