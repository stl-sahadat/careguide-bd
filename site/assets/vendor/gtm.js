/* Local replica shim for Google Tag Manager.
   The production page loads gtm.js from googletagmanager.com. Offline that
   request only produces a console error, so this shim keeps the dataLayer
   contract intact without any network access. */
(function () {
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event: 'gtm.js', 'gtm.start': Date.now(), localReplica: true });
})();
