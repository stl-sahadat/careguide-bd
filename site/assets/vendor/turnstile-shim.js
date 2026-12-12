/* Local replica shim for Cloudflare Turnstile.
   The contact / newsletter / auth forms enable their submit button only after
   a captcha token arrives. This shim satisfies that contract locally without
   contacting challenges.cloudflare.com. The bundled API accepts the token. */
(function () {
  var n = 0;
  window.turnstile = {
    render: function (el, opts) {
      var id = 'local-turnstile-' + ++n;
      opts = opts || {};
      setTimeout(function () {
        if (typeof opts.callback === 'function') opts.callback('local-turnstile-token-' + id);
      }, 250);
      return id;
    },
    reset: function () {},
    remove: function () {},
    getResponse: function () {
      return 'local-turnstile-token';
    },
  };
})();
