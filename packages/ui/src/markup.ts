import { dialogHeader } from "./dialogs";
import { icon } from "./icons";

export const APP_MARKUP = `
<div class="app-shell" data-multi-project="false" data-density="comfortable" data-focus="false">
  <nav id="projectRail" class="rail" aria-label="Projetos" hidden>
    <div class="rail-brand">DevPanel</div>
    <ul id="projectList" class="rail-list"></ul>
    <div class="rail-actions">
      <button id="btnAddProject" class="button ghost" type="button">${icon("plus")}Adicionar pasta</button>
      <button id="btnAddWorkspace" class="button ghost" type="button" hidden>${icon("plus")}Adicionar workspace</button>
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
          <input id="serviceSearch" type="search" name="service-search" placeholder="Buscar serviço…" aria-label="Buscar serviço" autocomplete="off" spellcheck="false" />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <div id="statusFilter" class="segmented" role="radiogroup" aria-label="Filtrar serviços por estado"></div>
        <button id="btnProjectMenu" class="button icon" type="button" aria-label="Mais opções do projeto">${icon("more")}</button>
      </div>
    </header>
    <div id="projectMap" class="map" aria-hidden="true" hidden>
      <span class="map-label">Mapa do projeto</span>
      <div id="mapCells" class="map-cells"></div>
      <ul class="map-legend">
        <li><i class="mark" data-status="running"></i>Rodando</li>
        <li><i class="mark" data-status="debugging"></i>Em debug</li>
        <li><i class="mark" data-status="crashed"></i>Caiu</li>
        <li><i class="mark" data-status="stopped"></i>Parado</li>
      </ul>
    </div>
    <div id="work" class="work" data-view="list">
      <section class="list-pane" aria-labelledby="listHeading">
        <h2 id="listHeading" class="visually-hidden">Serviços</h2>
        <div class="list-head" aria-hidden="true">
          <span></span><span>Serviço</span><span class="num">Porta</span><span class="num">CPU</span><span class="num">RAM</span><span></span>
        </div>
        <ul id="serviceList" class="service-list"></ul>
        <div id="listEmpty" class="empty" hidden></div>
      </section>
      <section id="detail" class="detail" aria-label="Serviço selecionado">
        <div id="detailEmpty" class="empty">Selecione um serviço na lista.</div>
        <div id="detailBody" class="detail-body" hidden>
          <header class="detail-head">
            <button id="btnBack" class="button ghost back" type="button">${icon("back")}Serviços</button>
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
                <select id="debugTarget" class="select" aria-label="Alvo do debug do Next"></select>
                <select id="debugBrowser" class="select" aria-label="Navegador do debug" hidden>
                  <option value="chrome">Chrome</option>
                  <option value="msedge">Edge</option>
                </select>
              </div>
              <button id="btnDevtools" class="button" type="button" hidden></button>
              <button id="btnEnv" class="button" type="button">Editar .env</button>
              <span id="customActions" class="custom-actions"></span>
              <span class="spacer"></span>
              <button id="btnFocus" class="button icon" type="button" aria-pressed="false" aria-label="Modo foco" title="Modo foco (F)">${icon("expand")}</button>
              <button id="btnServiceMenu" class="button icon" type="button" aria-label="Mais ações do serviço">${icon("more")}</button>
            </div>
          </header>
          <div class="tabs" role="tablist" aria-label="Saída do serviço">
            <button id="tab-logs" class="tab" type="button" role="tab" data-tab="logs" aria-controls="pane-logs" aria-selected="true">Logs</button>
            <button id="tab-terminal" class="tab" type="button" role="tab" data-tab="terminal" aria-controls="pane-terminal" aria-selected="false" tabindex="-1">Terminal</button>
            <button id="tab-github" class="tab" type="button" role="tab" data-tab="github" aria-controls="pane-github" aria-selected="false" tabindex="-1">GitHub Actions<span id="githubStatus" class="tab-status"></span></button>
          </div>
          <div id="pane-logs" class="pane" role="tabpanel" aria-labelledby="tab-logs">
            <div class="pane-toolbar">
              <label class="search small">
                ${icon("search")}
                <input id="logFilter" type="search" name="log-filter" placeholder="Filtrar logs…" aria-label="Filtrar logs" autocomplete="off" spellcheck="false" />
              </label>
              <button id="btnErrorsOnly" class="button small" type="button" aria-pressed="false">Só erros</button>
              <span class="spacer"></span>
              <button id="btnJumpEnd" class="button small" type="button" hidden>Novas linhas abaixo</button>
              <button id="btnCopyLogs" class="button small" type="button">Copiar</button>
              <button id="btnClearLogs" class="button small" type="button">Limpar</button>
            </div>
            <div id="logOutput" class="log-output" role="log" aria-label="Logs do serviço" tabindex="0"></div>
          </div>
          <div id="pane-terminal" class="pane" role="tabpanel" aria-labelledby="tab-terminal" hidden>
            <div id="terminalHosts" class="terminal-hosts"></div>
          </div>
          <div id="pane-github" class="pane" role="tabpanel" aria-labelledby="tab-github" hidden>
            <div class="pane-toolbar">
              <p id="githubTitle" class="github-title"></p>
              <span class="spacer"></span>
              <button id="btnGithubRefresh" class="button small" type="button">${icon("refresh")}Atualizar</button>
              <button id="btnGithubOpen" class="button small" type="button" hidden>${icon("external")}Abrir no GitHub</button>
            </div>
            <div class="github-body">
              <ul id="githubJobs" class="github-jobs" aria-label="Jobs do workflow"></ul>
              <pre id="githubLogs" class="github-logs" tabindex="0"></pre>
            </div>
          </div>
        </div>
      </section>
    </div>
  </main>
</div>
<section id="toasts" class="toasts" aria-label="Avisos" aria-live="polite"></section>
<dialog id="envDialog" class="dialog dialog-wide" aria-labelledby="envDialogTitle">
  ${dialogHeader("envDialogTitle", "Editar .env", "Fechar editor de .env")}
  <textarea id="envEditor" class="env-editor" name="env" spellcheck="false" autocomplete="off" aria-label="Conteúdo do arquivo .env"></textarea>
  <footer class="dialog-foot">
    <p id="envHint" class="dialog-hint">As variáveis valem a partir do próximo início do serviço.</p>
    <button id="btnEnvCancel" class="button" type="button">Cancelar</button>
    <button id="btnEnvSaveRestart" class="button" type="button" hidden>Salvar e reiniciar</button>
    <button id="btnEnvSave" class="button primary" type="button">Salvar</button>
  </footer>
</dialog>
<dialog id="actionsDialog" class="dialog dialog-wide" aria-labelledby="actionsDialogTitle">
  ${dialogHeader("actionsDialogTitle", "Configurar ações", "Fechar configuração de ações")}
  <div class="dialog-content actions-body">
    <section class="actions-section" aria-labelledby="builtinActionsTitle">
      <h3 id="builtinActionsTitle" class="section-title">Ações padrão</h3>
      <div id="builtinActionsList" class="actions-list"></div>
      <p class="field-hint">Use \${debugPort} no comando de Debug para receber a porta; sem ele, a porta vai por NODE_OPTIONS=--inspect.</p>
    </section>
    <section class="actions-section" aria-labelledby="customActionsTitle">
      <h3 id="customActionsTitle" class="section-title">Ações personalizadas</h3>
      <div id="customActionsList" class="actions-list"></div>
      <div><button id="btnAddCustomAction" class="button" type="button">${icon("plus")}Adicionar ação</button></div>
    </section>
  </div>
  <footer class="dialog-foot">
    <p class="dialog-hint">Comandos novos valem no próximo início. Ações personalizadas rodam no terminal do serviço.</p>
    <button id="btnActionsCancel" class="button" type="button">Cancelar</button>
    <button id="btnActionsSave" class="button primary" type="button">Salvar ações</button>
  </footer>
</dialog>
<dialog id="mcpDialog" class="dialog" aria-labelledby="mcpDialogTitle">
  ${dialogHeader("mcpDialogTitle", "Servidor MCP", "Fechar servidor MCP")}
  <div class="dialog-content">
    <p class="dialog-text">Deixe agentes de IA listarem, iniciarem, debugarem e lerem logs dos serviços deste painel.</p>
    <p id="mcpNotice" class="notice" role="status" hidden></p>
    <ul id="mcpClientList" class="mcp-clients" aria-label="Agentes de IA"></ul>
  </div>
  <footer class="dialog-foot">
    <code id="mcpCommand" class="mcp-command" translate="no"></code>
    <button id="btnMcpCopy" class="button" type="button">Copiar configuração JSON</button>
  </footer>
</dialog>
`;
