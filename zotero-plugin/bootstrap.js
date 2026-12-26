/* PureTranslate for Zotero (Zotero 7 - 10 bootstrapped plugin) */
/* global Zotero, ChromeUtils, Services */

var _ptRootURI = null;
var _ptPluginID = "puretranslate@yeyixuan.github.io";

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
  _ptPluginID = id || _ptPluginID;
  _ptRootURI = rootURI;
  const svc = _getServices();
  try {
    svc.scriptloader.loadSubScript(rootURI + "chrome/content/puretranslate.js", {
      Zotero,
      Services: svc,
      ChromeUtils: typeof ChromeUtils !== "undefined" ? ChromeUtils : undefined,
      console: typeof console !== "undefined" ? console : undefined,
      rootURI,
      pluginID: _ptPluginID,
      pluginVersion: version || "0.5.0",
    });
    if (Zotero.PureTranslate && typeof Zotero.PureTranslate.startup === "function") {
      await Zotero.PureTranslate.startup({
        id: _ptPluginID,
        version: version || "0.5.0",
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
    if (Zotero.PureTranslate && typeof Zotero.PureTranslate.onMainWindowLoad === "function") {
      Zotero.PureTranslate.onMainWindowLoad(window);
    }
  } catch (err) {
    if (typeof Zotero !== "undefined" && Zotero.logError) {
      Zotero.logError(err);
    }
  }
}

function onMainWindowUnload({ window }) {
  try {
    if (Zotero.PureTranslate && typeof Zotero.PureTranslate.onMainWindowUnload === "function") {
      Zotero.PureTranslate.onMainWindowUnload(window);
    }
  } catch (err) {
    if (typeof Zotero !== "undefined" && Zotero.logError) {
      Zotero.logError(err);
    }
  }
}

function shutdown() {
  try {
    if (Zotero.PureTranslate && typeof Zotero.PureTranslate.shutdown === "function") {
      Zotero.PureTranslate.shutdown();
    }
  } catch (err) {
    if (typeof Zotero !== "undefined" && Zotero.logError) {
      Zotero.logError(err);
    }
  }
  try {
    delete Zotero.PureTranslate;
  } catch (_) {}
}
