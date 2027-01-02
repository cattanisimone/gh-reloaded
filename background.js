// background.js — the extension's one service worker entry point.
//
// This file itself knows nothing about any specific feature: it just
// opens Settings from the toolbar icon and routes incoming messages to
// whichever feature module declares a matching MESSAGE_TYPE. Add a new
// feature's background logic to FEATURES and it's wired in automatically
// — see background/dependency-graph.js for the shape a feature module
// takes, and CONTRIBUTING.md for the full walkthrough.

import { hasAnyToken } from "./lib/github-api.js";
import * as dependencyGraph from "./background/dependency-graph.js";
import * as boardDependencies from "./background/board-dependencies.js";
import * as standupMode from "./background/standup-mode.js";
import * as htmlPreview from "./background/html-preview.js";
import * as htmlPreviewLanding from "./background/html-preview-landing.js";
import * as myIssues from "./background/my-issues.js";
import * as prTriage from "./background/pr-triage.js";
import * as githubStatus from "./background/github-status.js";
import * as notifications from "./background/notifications.js";
import * as quickAssign from "./background/quick-assign.js";
import * as linkedPrStatus from "./background/linked-pr-status.js";
import * as imageGallery from "./background/image-gallery.js";
import * as actionsLogShortcuts from "./background/actions-log-shortcuts.js";
import * as quickJump from "./background/quick-jump.js";
import * as viewedFolders from "./background/viewed-folders.js";
import * as prDependencies from "./background/pr-dependencies.js";

const FEATURES = [dependencyGraph, boardDependencies, standupMode, htmlPreview, ...htmlPreviewLanding.HANDLERS, myIssues, prTriage, githubStatus, githubStatus.recentIncidents, notifications, notifications.settings, notifications.fillPage, linkedPrStatus, linkedPrStatus.detail, linkedPrStatus.settings, quickAssign, imageGallery, imageGallery.probeFile, imageGallery.suppression, imageGallery.consumption, actionsLogShortcuts, actionsLogShortcuts.open, quickJump, quickJump.state, quickJump.search, quickJump.visit, quickJump.openSettings, viewedFolders, prDependencies];

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const feature = FEATURES.find((f) => f.MESSAGE_TYPE === msg?.type);
  if (!feature) return;

  (async () => {
    const hasToken = await hasAnyToken();
    try {
      const data = await feature.handleMessage(msg.payload, sender);
      sendResponse({ ok: true, hasToken, ...data });
    } catch (e) {
      sendResponse({ ok: false, error: e.message || String(e), status: e.status, hasToken });
    }
  })();

  return true; // keep the message channel open for the async sendResponse
});
