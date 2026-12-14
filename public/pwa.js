"use strict";

(function () {
  var promptEvent = null;
  var banner = document.getElementById("pwa-install");
  var message = document.getElementById("pwa-install-message");
  var install = document.getElementById("pwa-install-button");
  var dismiss = document.getElementById("pwa-install-dismiss");
  var status = document.getElementById("pwa-status");
  var registrationError = false;
  function updateStatus() {
    status.hidden = navigator.onLine && !registrationError;
    status.textContent = !navigator.onLine ?
      "Offline. Previously loaded information may be visible; reconnect to load or save changes." :
      registrationError ? "Offline app setup failed. The online app remains available." : "";
  }
  var standalone = window.matchMedia && window.matchMedia("(display-mode: standalone)").matches;
  var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("/sw.js").catch(function (error) {
      console.error("LeadOx offline shell could not be registered:", error);
      registrationError = true;
      updateStatus();
    });
  }
  window.addEventListener("online", updateStatus);
  window.addEventListener("offline", updateStatus);
  updateStatus();
  if (ios && !standalone && !navigator.standalone) {
    message.textContent = "On Safari, use Share, then Add to Home Screen.";
    banner.hidden = false;
  }
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    promptEvent = event;
    message.textContent = "Install LeadOx for quick access.";
    install.hidden = false;
    banner.hidden = false;
  });
  window.addEventListener("appinstalled", function () { promptEvent = null; banner.hidden = true; });
  install.addEventListener("click", async function () {
    if (!promptEvent) return;
    var pending = promptEvent;
    promptEvent = null;
    install.hidden = true;
    try { await pending.prompt(); await pending.userChoice; }
    catch (error) { message.textContent = "Installation could not be started. Use your browser's install menu."; }
  });
  dismiss.addEventListener("click", function () { banner.hidden = true; });
})();
