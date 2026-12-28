/* SciLocalTranslate for Zotero (Zotero 7 - 11 bootstrapped plugin) */
/* global Zotero, ChromeUtils, Services */

var _sltRootURI = null;
var _sltPluginID = "scilocaltranslate@yeyixuan.github.io";

function _getServices() {
  if (typeof Services !== "undefined" && Services) return Services;
  try {
    return ChromeUtils.import("resource://gre/modules/Services.jsm").Services;
  } catch (_) {
    return globalThis.Services;
  }
}

function install() {}

function uninstall() {}

async function startup({ id, version, rootURI }) {
  _sltPluginID = id || _sltPluginID;
  _sltRootURI = rootURI;
  const svc = _getServices();
  try {
    svc.scriptloader.loadSubScript(rootURI + "chrome/content/scilocaltranslate.js", {
      Zotero,
      Services: svc,
      ChromeUtils: typeof ChromeUtils !== "undefined" ? ChromeUtils : undefined,
      console: typeof console !== "undefined" ? console : undefined,
      rootURI,
      pluginID: _sltPluginID,
      pluginVersion: version || "0.7.0",
    });
    if (Zotero.SciLocalTranslate && typeof Zotero.SciLocalTranslate.startup === "function") {
      await Zotero.SciLocalTranslate.startup({
        id: _sltPluginID,
        version: version || "0.7.0",
        rootURI,
      });
    }
  } catch (err) {
    if (typeof Zotero !== "undefined" && Zotero.logError) {
      Zotero.logError(err);
    }
  }
}

function onMainWindowLoad({ window }) {
  try {
    if (Zotero.SciLocalTranslate && typeof Zotero.SciLocalTranslate.onMainWindowLoad === "function") {
      Zotero.SciLocalTranslate.onMainWindowLoad(window);
    }
  } catch (err) {
    if (typeof Zotero !== "undefined" && Zotero.logError) {
      Zotero.logError(err);
    }
  }
}

function onMainWindowUnload({ window }) {
  try {
    if (Zotero.SciLocalTranslate && typeof Zotero.SciLocalTranslate.onMainWindowUnload === "function") {
      Zotero.SciLocalTranslate.onMainWindowUnload(window);
    }
  } catch (err) {
    if (typeof Zotero !== "undefined" && Zotero.logError) {
      Zotero.logError(err);
    }
  }
}

function shutdown() {
  try {
    if (Zotero.SciLocalTranslate && typeof Zotero.SciLocalTranslate.shutdown === "function") {
      Zotero.SciLocalTranslate.shutdown();
    }
  } catch (err) {
    if (typeof Zotero !== "undefined" && Zotero.logError) {
      Zotero.logError(err);
    }
  }
  try {
    delete Zotero.SciLocalTranslate;
  } catch (_) {}
}
