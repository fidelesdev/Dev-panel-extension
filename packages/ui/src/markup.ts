import { dialogHeader } from "./dialogs";
import { t } from "./i18n";
import { icon } from "./icons";

/** Built after the locale is set; every string comes from the static catalog, never from user data. */
export function appMarkup(): string {
  return `
<div class="app-shell" data-multi-project="false" data-density="comfortable" data-focus="false">
  <nav id="projectRail" class="rail" aria-label="${t("rail.label")}" hidden>
    <div class="rail-brand" translate="no">DevPanel</div>
    <ul id="projectList" class="rail-list"></ul>
    <div class="rail-actions">
      <button id="btnAddProject" class="button ghost" type="button">${icon("plus")}${t("rail.addFolder")}</button>
      <button id="btnAddWorkspace" class="button ghost" type="button" hidden>${icon("plus")}${t("rail.addWorkspace")}</button>
    </div>
  </nav>
  <main class="main">
    <header class="header">
      <div class="header-title">
        <span id="projectBadge" class="project-badge" aria-hidden="true" hidden></span>
        <h1 id="projectTitle" class="project-title">DevPanel</h1>
        <p id="projectSummary" class="summary"></p>
      </div>
      <div class="header-tools">
        <label class="search">
          ${icon("search")}
          <input id="serviceSearch" type="search" name="service-search" placeholder="${t("search.placeholder")}" aria-label="${t("search.label")}" autocomplete="off" spellcheck="false" />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <div id="statusFilter" class="segmented" role="radiogroup" aria-label="${t("filter.groupLabel")}"></div>
        <button id="btnProjectMenu" class="button icon" type="button" aria-label="${t("projectMenu.label")}">${icon("more")}</button>
      </div>
    </header>
    <div id="projectMap" class="map" aria-hidden="true" hidden>
      <span class="map-label">${t("map.title")}</span>
      <div id="mapCells" class="map-cells"></div>
      <ul class="map-legend">
        <li><i class="mark" data-status="running"></i>${t("status.running")}</li>
        <li><i class="mark" data-status="debugging"></i>${t("status.debugging")}</li>
        <li><i class="mark" data-status="crashed"></i>${t("status.crashed")}</li>
        <li><i class="mark" data-status="stopped"></i>${t("status.stopped")}</li>
      </ul>
    </div>
    <div id="work" class="work" data-view="list">
      <section class="list-pane" aria-labelledby="listHeading">
        <h2 id="listHeading" class="visually-hidden">${t("list.heading")}</h2>
        <div class="list-head" aria-hidden="true">
          <span></span><span>${t("list.col.service")}</span><span class="num">${t("list.col.port")}</span><span class="num">${t("list.col.cpu")}</span><span class="num">${t("list.col.ram")}</span><span></span>
        </div>
        <ul id="serviceList" class="service-list"></ul>
        <div id="listEmpty" class="empty" hidden></div>
      </section>
      <section id="detail" class="detail" aria-label="${t("detail.label")}">
        <div id="detailEmpty" class="empty">${t("detail.empty")}</div>
        <div id="detailBody" class="detail-body" hidden>
          <header class="detail-head">
            <button id="btnBack" class="button ghost back" type="button">${icon("back")}${t("detail.back")}</button>
            <div class="detail-title-row">
              <i id="detailMark" class="mark"></i>
              <h2 id="detailName" class="detail-name" tabindex="-1"></h2>
              <span id="detailStatus" class="status-badge"></span>
            </div>
            <p id="detailMeta" class="detail-meta"></p>
            <p id="detailRuntime" class="detail-runtime"></p>
            <div class="detail-actions">
              <button id="btnPrimary" class="button primary" type="button"></button>
              <button id="btnSecondary" class="button" type="button"></button>
              <div id="debugTargets" class="debug-targets" hidden>
                <select id="debugTarget" class="select" aria-label="${t("detail.debugTarget")}"></select>
                <select id="debugBrowser" class="select" aria-label="${t("detail.debugBrowser")}" hidden>
                  <option value="chrome">Chrome</option>
                  <option value="msedge">Edge</option>
                </select>
              </div>
              <button id="btnDevtools" class="button" type="button" hidden></button>
              <button id="btnEnv" class="button" type="button"></button>
              <span id="customActions" class="custom-actions"></span>
              <span class="spacer"></span>
              <button id="btnFocus" class="button icon" type="button" aria-pressed="false" aria-label="${t("detail.focus")}" title="${t("detail.focusTitle")}">${icon("expand")}</button>
              <button id="btnServiceMenu" class="button icon" type="button" aria-label="${t("detail.menu")}">${icon("more")}</button>
            </div>
          </header>
          <div class="tabs" role="tablist" aria-label="${t("tabs.label")}">
            <button id="tab-logs" class="tab" type="button" role="tab" data-tab="logs" aria-controls="pane-logs" aria-selected="true">${t("tab.logs")}</button>
            <button id="tab-terminal" class="tab" type="button" role="tab" data-tab="terminal" aria-controls="pane-terminal" aria-selected="false" tabindex="-1">${t("tab.terminal")}</button>
            <button id="tab-github" class="tab" type="button" role="tab" data-tab="github" aria-controls="pane-github" aria-selected="false" tabindex="-1">${t("tab.github")}<span id="githubStatus" class="tab-status"></span></button>
          </div>
          <div id="pane-logs" class="pane" role="tabpanel" aria-labelledby="tab-logs">
            <div class="pane-toolbar">
              <label class="search small">
                ${icon("search")}
                <input id="logFilter" type="search" name="log-filter" placeholder="${t("logs.filterPlaceholder")}" aria-label="${t("logs.filterLabel")}" autocomplete="off" spellcheck="false" />
              </label>
              <button id="btnErrorsOnly" class="button small" type="button" aria-pressed="false">${t("logs.errorsOnly")}</button>
              <span class="spacer"></span>
              <button id="btnJumpEnd" class="button small" type="button" hidden>${t("logs.newLines")}</button>
              <button id="btnCopyLogs" class="button small" type="button">${t("action.copy")}</button>
              <button id="btnClearLogs" class="button small" type="button">${t("action.clear")}</button>
            </div>
            <div id="logOutput" class="log-output" role="log" aria-label="${t("logs.label")}" tabindex="0"></div>
          </div>
          <div id="pane-terminal" class="pane" role="tabpanel" aria-labelledby="tab-terminal" hidden>
            <div id="terminalHosts" class="terminal-hosts"></div>
          </div>
          <div id="pane-github" class="pane" role="tabpanel" aria-labelledby="tab-github" hidden>
            <div class="pane-toolbar">
              <p id="githubTitle" class="github-title"></p>
              <span class="spacer"></span>
              <button id="btnGithubRefresh" class="button small" type="button">${icon("refresh")}${t("action.refresh")}</button>
              <button id="btnGithubOpen" class="button small" type="button" hidden>${icon("external")}${t("github.open")}</button>
            </div>
            <div class="github-body">
              <ul id="githubJobs" class="github-jobs" aria-label="${t("github.jobsLabel")}"></ul>
              <pre id="githubLogs" class="github-logs" tabindex="0"></pre>
            </div>
          </div>
        </div>
      </section>
    </div>
  </main>
</div>
<section id="toasts" class="toasts" aria-label="${t("toasts.region")}" aria-live="polite"></section>
<dialog id="envDialog" class="dialog dialog-wide" aria-labelledby="envDialogTitle">
  ${dialogHeader("envDialogTitle", t("env.title"), t("env.close"))}
  <textarea id="envEditor" class="env-editor" name="env" spellcheck="false" autocomplete="off" aria-label="${t("env.editorLabel")}"></textarea>
  <footer class="dialog-foot">
    <p id="envHint" class="dialog-hint">${t("env.hint")}</p>
    <button id="btnEnvCancel" class="button" type="button">${t("action.cancel")}</button>
    <button id="btnEnvSaveRestart" class="button" type="button" hidden>${t("env.saveRestart")}</button>
    <button id="btnEnvSave" class="button primary" type="button">${t("action.save")}</button>
  </footer>
</dialog>
<dialog id="actionsDialog" class="dialog dialog-wide" aria-labelledby="actionsDialogTitle">
  ${dialogHeader("actionsDialogTitle", t("actions.title"), t("actions.close"))}
  <div class="dialog-content actions-body">
    <section class="actions-section" aria-labelledby="builtinActionsTitle">
      <h3 id="builtinActionsTitle" class="section-title">${t("actions.builtin")}</h3>
      <div id="builtinActionsList" class="actions-list"></div>
      <p class="field-hint">${t("actions.debugHint")}</p>
    </section>
    <section class="actions-section" aria-labelledby="customActionsTitle">
      <h3 id="customActionsTitle" class="section-title">${t("actions.custom")}</h3>
      <div id="customActionsList" class="actions-list"></div>
      <div><button id="btnAddCustomAction" class="button" type="button">${icon("plus")}${t("actions.add")}</button></div>
    </section>
  </div>
  <footer class="dialog-foot">
    <p class="dialog-hint">${t("actions.footerHint")}</p>
    <button id="btnActionsCancel" class="button" type="button">${t("action.cancel")}</button>
    <button id="btnActionsSave" class="button primary" type="button">${t("actions.save")}</button>
  </footer>
</dialog>
<dialog id="mcpDialog" class="dialog" aria-labelledby="mcpDialogTitle">
  ${dialogHeader("mcpDialogTitle", t("mcp.title"), t("mcp.close"))}
  <div class="dialog-content">
    <p class="dialog-text">${t("mcp.intro")}</p>
    <p id="mcpNotice" class="notice" role="status" hidden></p>
    <ul id="mcpClientList" class="mcp-clients" aria-label="${t("mcp.clientsLabel")}"></ul>
  </div>
  <footer class="dialog-foot">
    <code id="mcpCommand" class="mcp-command" translate="no"></code>
    <button id="btnMcpCopy" class="button" type="button">${t("mcp.copy")}</button>
  </footer>
</dialog>
`;
}
