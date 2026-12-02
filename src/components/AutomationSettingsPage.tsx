import React, { useEffect, useState } from 'react';
import { Settings, Database, RefreshCw, MessageCircle, Bot, FileText, HardDrive, AlertTriangle, Save, Radar, Play, Zap, ChevronDown } from 'lucide-react';

interface HumanizeSettings {
  enabled: boolean;
  replyStartHour: number;
  replyEndHour: number;
  prospectStartHour: number;
  prospectEndHour: number;
  prospectWeekdaysOnly: boolean;
  typingBaseMs: number;
  typingPerCharMs: number;
  typingMaxMs: number;
  pauseMinSeconds: number;
  pauseMaxSeconds: number;
  dailyTotalCap: number;
  dailyNewCap: number;
}

interface AutopilotSettings {
  enabled: boolean;
  autoProspect: boolean;
  minScore: number;
  dailyNewCap: number;
  minPopulation: number;
  maxPopulation: number;
  uf: string | null;
  /** Trava a rotação no DF e ignora o filtro de população. */
  dfOnly: boolean;
  skipWithWebsite: boolean;
}

interface AutopilotStatus {
  settings: AutopilotSettings;
  state: { armedUntil: string | null; lastSummary: string | null; collectedToday: number; searchedToday: number; prospectedToday: number; lastError: string | null };
  armed: boolean;
  budget: {
    configured: boolean;
    monthlyQuota: number;
    remainingThisMonth: number;
    daysLeftInCycle: number;
    dailyBudget: number;
    usedToday: number;
    remainingToday: number;
    intervalMinutes: number;
    windowStartHour: number;
    windowEndHour: number;
    windowOpen: boolean;
    nextRunAt: string | null;
    keys?: number;
  };
  candidatesReady: number;
}

interface AutomationSettings {
  schedulerEnabled: boolean;
  backupEnabled: boolean;
  backupIntervalHours: number;
  typeformPollingEnabled: boolean;
  typeformIntervalMin: number;
  whatsappAutoIntent: boolean;
  whatsappAutoPipeline: boolean;
  whatsappAutoFollowUp: boolean;
  intentAi: boolean;
  agentEnabled: boolean;
  preferClara: boolean;
  autopilotAutoEnrich: boolean;
  autopilotAnalyzeTopN: number;
  autopilotSendPitches: boolean;
  cadenceEnabled: boolean;
  cadenceDailyCap: number;
  humanize: HumanizeSettings;
}

interface HumanizeStatus {
  enabled: boolean;
  usage: { sentToday: number; newContactsToday: number };
  remaining: { total: number; newContacts: number };
  withinWindow: { reply: boolean; prospect: boolean };
  nextSendAt: string | null;
  lastSendAt: string | null;
}

const NumField: React.FC<{
  label: string;
  value: number;
  min?: number;
  max?: number;
  suffix?: string;
  onCommit: (v: number) => void;
}> = ({ label, value, min = 0, max = 9999, suffix, onCommit }) => (
  <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
    {label}
    <input
      type="number"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onCommit(Math.min(max, Math.max(min, Math.floor(Number(e.target.value) || 0))))}
      className="w-20 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm font-normal"
    />
    {suffix && <span className="font-normal text-slate-500">{suffix}</span>}
  </label>
);

const AUTOMATION_SECTIONS_KEY = 'leadradar.automation.sections.collapsed.v1';

/** Na primeira visita os blocos de infra vêm recolhidos: a página tinha 2.485px. */
const DEFAULT_COLLAPSED_SECTIONS = ['backup', 'typeform', 'mcp'];

function readCollapsedSections(): string[] {
  try {
    const raw = localStorage.getItem(AUTOMATION_SECTIONS_KEY);
    if (!raw) return DEFAULT_COLLAPSED_SECTIONS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : DEFAULT_COLLAPSED_SECTIONS;
  } catch {
    return DEFAULT_COLLAPSED_SECTIONS;
  }
}

/** Bloco de configuração em accordeon: a página tinha 2.485px de rolagem. */
const SettingsCard: React.FC<{
  id: string;
  title: string;
  icon: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}> = ({ id, title, icon, open, onToggle, children }) => (
  <section id={`setting-${id}`} className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="w-full flex items-center gap-2 px-5 py-4 text-left hover:bg-slate-50 cursor-pointer"
    >
      {icon}
      <span className="flex-1 font-bold text-slate-900 text-sm">{title}</span>
      <span className="text-[11px] font-semibold text-slate-500">{open ? 'recolher' : 'expandir'}</span>
      <ChevronDown className={`w-4 h-4 text-slate-500 transition-transform ${open ? '' : '-rotate-90'}`} />
    </button>
    {open && <div className="px-5 pb-5 space-y-4">{children}</div>}
  </section>
);

const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; danger?: boolean; label: string }> = ({ checked, onChange, danger, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    title={label}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 ${checked ? (danger ? 'bg-amber-600' : 'bg-indigo-600') : 'bg-slate-300'}`}
  >
    <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
  </button>
);

/** Chaves de alerta que o servidor grava; a tela mostra o que aconteceu. */
const ALERT_LABEL: Record<string, string> = {
  ia_falhou: 'IA não escreveu',
  envio_falhou: 'Envio falhou',
  resposta_bloqueada: 'Envio bloqueado',
  bot_cliente: 'Bot do cliente',
  clara_falhou: 'Clara falhou',
  relatorio_mensal: 'Relatório mensal',
};

export const AutomationSettingsPage: React.FC = () => {
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [humanizeStatus, setHumanizeStatus] = useState<HumanizeStatus | null>(null);
  const [auto, setAuto] = useState<AutopilotStatus | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<string[]>(() => readCollapsedSections());
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const toggleSection = (id: string) => {
    const next = collapsedSections.includes(id)
      ? collapsedSections.filter((item) => item !== id)
      : [...collapsedSections, id];
    setCollapsedSections(next);
    try {
      localStorage.setItem(AUTOMATION_SECTIONS_KEY, JSON.stringify(next));
    } catch {
      /* modo privado */
    }
  };

  const loadStatus = async () => {
    try {
      const r = await fetch('/api/whatsapp/humanize');
      const d = await r.json();
      if (d?.success) setHumanizeStatus(d as HumanizeStatus);
    } catch {
      /* painel de consumo é informativo */
    }
  };

  const loadAutopilot = async () => {
    try {
      const r = await fetch('/api/autopilot/status');
      const d = await r.json();
      if (d?.success) setAuto(d as AutopilotStatus);
    } catch { /* painel informativo */ }
  };

  const load = async () => {
    const r = await fetch('/api/automation/settings');
    const d = await r.json();
    if (d?.success) setSettings(d.settings);
    void loadStatus();
    void loadAutopilot();
  };
  useEffect(() => { void load(); }, []);

  const updateAutopilot = async (patch: Partial<AutopilotSettings>) => {
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch('/api/autopilot/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const d = await r.json();
      if (!d?.success) throw new Error(d?.error || 'Falha ao salvar');
      setMsg('Salvo');
      void loadAutopilot();
      setTimeout(() => setMsg(null), 2000);
    } catch (e: any) {
      setMsg(e?.message || 'Erro ao salvar');
      void loadAutopilot();
    } finally { setSaving(false); }
  };

  const runAutopilotNow = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch('/api/autopilot/run-now', { method: 'POST' });
      const d = await r.json();
      setMsg(d?.success ? (d.summary || 'Busca executada') : (d?.error || d?.reason || 'Não rodou'));
      void loadAutopilot();
      setTimeout(() => setMsg(null), 6000);
    } catch (e: any) {
      setMsg(e?.message || 'Erro na busca');
    } finally { setSaving(false); }
  };

  const update = async (patch: Partial<AutomationSettings>) => {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch('/api/automation/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const d = await r.json();
      if (!d?.success) throw new Error(d?.error || 'Falha ao salvar');
      setSettings(d.settings);
      setMsg('Salvo');
      setTimeout(() => setMsg(null), 2000);
    } catch (e: any) {
      setMsg(e?.message || 'Erro ao salvar');
      void load();
    } finally { setSaving(false); }
  };

  const updateHumanize = async (patch: Partial<HumanizeSettings>) => {
    if (!settings) return;
    const next = { ...settings, humanize: { ...settings.humanize, ...patch } };
    setSettings(next);
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch('/api/automation/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ humanize: patch }) });
      const d = await r.json();
      if (!d?.success) throw new Error(d?.error || 'Falha ao salvar');
      setSettings(d.settings);
      setMsg('Salvo');
      void loadStatus();
      setTimeout(() => setMsg(null), 2000);
    } catch (e: any) {
      setMsg(e?.message || 'Erro ao salvar');
      void load();
    } finally { setSaving(false); }
  };

  if (!settings) return <div className="p-8 text-center text-slate-500 text-sm">Carregando automações...</div>;

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><Settings className="w-6 h-6 text-indigo-600" /> Automação do Projeto</h1>
          <p className="text-sm text-slate-600 mt-1">Ligue ou desligue cada etapa automática. Desativar não apaga dados, só pausa a execução.</p>
        </div>
        {saving && <span className="text-xs font-bold text-indigo-600 flex items-center gap-1"><RefreshCw className="w-3 h-3 animate-spin" /> Salvando...</span>}
        {msg && <span className="text-xs font-bold text-emerald-600">{msg}</span>}
      </div>

      <SettingsCard
        id="coleta"
        title="Coleta de leads (Google Maps)"
        icon={<Radar className="w-4 h-4 text-orange-600" />}
        open={!collapsedSections.includes('coleta')}
        onToggle={() => toggleSection('coleta')}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 mt-1">
              Divide a cota mensal pelos dias restantes do ciclo e faz as buscas espaçadas dentro da janela. Depois prospecta os melhores leads encontrados.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void runAutopilotNow()}
            disabled={saving || !auto?.budget?.configured}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-orange-600 text-white hover:bg-orange-700 disabled:bg-slate-300"
          >
            <Play className="w-3 h-3" /> Buscar agora
          </button>
        </div>

        {auto && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11.5px] font-semibold text-slate-600">Orçamento hoje</div>
                <div className="text-lg font-bold text-slate-900">{auto.budget.usedToday}/{auto.budget.dailyBudget}</div>
                <div className="text-[11px] text-slate-500">buscas usadas</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11.5px] font-semibold text-slate-600">Cota do ciclo</div>
                <div className="text-lg font-bold text-slate-900">{auto.budget.remainingThisMonth}</div>
                <div className="text-[11px] text-slate-500">
                  de {auto.budget.monthlyQuota}
                  {auto.budget.keys && auto.budget.keys > 1 ? ` · ${auto.budget.keys} chaves` : ''} · {auto.budget.daysLeftInCycle} {auto.budget.daysLeftInCycle === 1 ? 'dia' : 'dias'}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11.5px] font-semibold text-slate-600">Intervalo</div>
                <div className="text-lg font-bold text-slate-900">{auto.budget.intervalMinutes} min</div>
                <div className="text-[11px] text-slate-500">{auto.budget.windowOpen ? 'janela aberta' : 'janela fechada'}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="text-[11.5px] font-semibold text-slate-600">Hoje</div>
                <div className="text-lg font-bold text-slate-900">{auto.state.collectedToday}</div>
                <div className="text-[11px] text-slate-500">leads · {auto.state.prospectedToday} contatados</div>
              </div>
            </div>

            <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
              <span>
                {auto.armed
                  ? `Ativa desde ${auto.state.armedUntil ? new Date(auto.state.armedUntil).toLocaleString('pt-BR') : '-'}`
                  : 'Pausada. Abra o app para ativar.'}
              </span>
              <span>{auto.budget.nextRunAt ? `próxima busca: ${new Date(auto.budget.nextRunAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'sem próxima busca'}</span>
              <span>{auto.candidatesReady} {auto.candidatesReady === 1 ? 'lead pronto' : 'leads prontos'} para contato</span>
              {auto.state.lastSummary && <span className="text-slate-500">último: {auto.state.lastSummary}</span>}
              {auto.state.lastError && <span className="text-amber-600">erro: {auto.state.lastError}</span>}
            </div>

            <div className="flex items-center justify-between py-2 border-t border-b border-slate-100">
              <div>
                <div className="text-sm font-semibold text-slate-800">Coleta automática</div>
                <div className="text-xs text-slate-500">Enquanto o app estiver aberto (armado por 8h), faz uma busca espaçada por vez.</div>
              </div>
              <Toggle checked={auto.settings.enabled} onChange={(v) => void updateAutopilot({ enabled: v })} label="Coleta automática de leads" />
            </div>

            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <div>
                <div className="text-sm font-semibold text-slate-800">Prospectar os melhores</div>
                <div className="text-xs text-slate-500">Manda o primeiro contato no WhatsApp para o lead de maior score (respeita a humanização e o limite de contatos novos por dia).</div>
              </div>
              <Toggle checked={auto.settings.autoProspect} onChange={(v) => void updateAutopilot({ autoProspect: v })} label="Prospectar automaticamente os melhores leads" />
            </div>

            <div className="flex items-start justify-between gap-3 py-2 border-b border-slate-100">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-800">Buscar só no Distrito Federal</div>
                <div className="text-xs text-slate-500">
                  Trava a rotação no DF e ignora o filtro de população. Sem isto, Brasília (2,8 milhões) fica de fora do
                  teto de 200 mil e a coleta só traz cidade do interior. Ligado, entra uma região por vez — Taguatinga,
                  Águas Claras, Guará, Ceilândia… Desligue quando quiser voltar a rodar o Brasil.
                </div>
              </div>
              <Toggle
                checked={auto.settings.dfOnly ?? false}
                onChange={(v) => void updateAutopilot({ dfOnly: v })}
                label="Buscar somente no Distrito Federal"
              />
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="text-xs font-bold text-slate-600 flex items-center gap-2">
                Score mínimo
                <input type="number" min={0} max={100} value={auto.settings.minScore}
                  onChange={(e) => void updateAutopilot({ minScore: Math.max(0, Math.min(100, Math.floor(Number(e.target.value) || 0))) })}
                  className="w-16 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-normal" />
              </label>
              <label className="text-xs font-bold text-slate-600 flex items-center gap-2">
                Contatos por dia
                <input type="number" min={0} max={30} value={auto.settings.dailyNewCap}
                  onChange={(e) => void updateAutopilot({ dailyNewCap: Math.max(0, Math.min(30, Math.floor(Number(e.target.value) || 0))) })}
                  className="w-16 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-normal" />
              </label>
              <label className="text-xs font-bold text-slate-600 flex items-center gap-2">
                Janela
                <input type="number" min={0} max={23} value={auto.budget.windowStartHour}
                  onChange={(e) => void fetch('/api/autopilot/window', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ startHour: Number(e.target.value), endHour: auto.budget.windowEndHour }) }).then(() => void loadAutopilot())}
                  className="w-14 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-normal" />
                <Zap className="w-3 h-3 text-slate-500" />
                <input type="number" min={0} max={23} value={auto.budget.windowEndHour}
                  onChange={(e) => void fetch('/api/autopilot/window', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ startHour: auto.budget.windowStartHour, endHour: Number(e.target.value) }) }).then(() => void loadAutopilot())}
                  className="w-14 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-normal" />
                <span className="font-normal text-slate-500">h</span>
              </label>
            </div>
          </>
        )}
      </SettingsCard>

      <SettingsCard
        id="backup"
        title="Backup do banco"
        icon={<HardDrive className="w-4 h-4 text-sky-600" />}
        open={!collapsedSections.includes('backup')}
        onToggle={() => toggleSection('backup')}
      >
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Backup automático</div>
            <div className="text-xs text-slate-500">Snapshot diário do SQLite em data/backups (VACUUM INTO).</div>
          </div>
          <Toggle checked={settings.backupEnabled} onChange={(v) => void update({ backupEnabled: v })} label="Backup automático do banco" />
        </div>
        <div className="flex items-center gap-3">
          <label className="text-xs font-bold text-slate-600">Intervalo (horas)</label>
          <input type="number" min={1} max={168} value={settings.backupIntervalHours} onChange={(e) => void update({ backupIntervalHours: Math.max(1, Math.floor(Number(e.target.value) || 24)) })} className="w-20 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm" />
          <span className="text-xs text-slate-500">Requer reinício</span>
        </div>
      </SettingsCard>

      <SettingsCard
        id="typeform"
        title="Typeform (briefings)"
        icon={<FileText className="w-4 h-4 text-violet-600" />}
        open={!collapsedSections.includes('typeform')}
        onToggle={() => toggleSection('typeform')}
      >
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Polling automático</div>
            <div className="text-xs text-slate-500">Busca respostas do formulário a cada N minutos e importa para o projeto.</div>
          </div>
          <Toggle checked={settings.typeformPollingEnabled} onChange={(v) => void update({ typeformPollingEnabled: v })} label="Polling automático do Typeform" />
        </div>
        <div className="flex items-center gap-3">
          <label className="text-xs font-bold text-slate-600">Intervalo (min)</label>
          <input type="number" min={1} max={60} value={settings.typeformIntervalMin} onChange={(e) => void update({ typeformIntervalMin: Math.max(1, Math.floor(Number(e.target.value) || 5)) })} className="w-20 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm" />
        </div>
      </SettingsCard>

      <SettingsCard
        id="whatsapp"
        title="WhatsApp (recebimento e intenção)"
        icon={<MessageCircle className="w-4 h-4 text-emerald-600" />}
        open={!collapsedSections.includes('whatsapp')}
        onToggle={() => toggleSection('whatsapp')}
      >
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Clara responde primeiro</div>
            <div className="text-xs text-slate-500">
              A Clara (fora do app) escreve e envia a resposta, com todo o contexto da conversa. A IA interna do app só
              entra se ela não responder em alguns minutos.
            </div>
          </div>
          <Toggle checked={settings.preferClara} onChange={(v) => void update({ preferClara: v })} label="Clara responde primeiro" />
        </div>
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Resposta automática pela IA interna</div>
            <div className="text-xs text-slate-500">
              {settings.preferClara
                ? 'Ligada como rede de segurança: só responde conversa parada há alguns minutos (evita duas respostas para o mesmo lead).'
                : 'Ligada em primeiro lugar: responde na hora com o compositor interno (Gemini), sem esperar a Clara.'}
            </div>
          </div>
          <Toggle checked={settings.agentEnabled} onChange={(v) => void update({ agentEnabled: v })} label="Resposta automática pela IA interna" />
        </div>
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Classificar intenção automaticamente</div>
            <div className="text-xs text-slate-500">Lê a resposta do cliente e marca se ele recusou, se quer saber mais ou se pediu preço.</div>
          </div>
          <Toggle checked={settings.whatsappAutoIntent} onChange={(v) => void update({ whatsappAutoIntent: v })} label="Classificar intenção das mensagens" />
        </div>
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Mover pipeline automaticamente</div>
            <div className="text-xs text-slate-500">Recusa → Perdeu, interesse/preço → Em Negociação. Requer intenção ligada.</div>
          </div>
          <Toggle checked={settings.whatsappAutoPipeline} onChange={(v) => void update({ whatsappAutoPipeline: v })} label="Mover o lead no pipeline pela intenção" />
        </div>
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Criar follow-up automático</div>
            <div className="text-xs text-slate-500">Interesse/preço cria interação pendente com próximo contato agora.</div>
          </div>
          <Toggle checked={settings.whatsappAutoFollowUp} onChange={(v) => void update({ whatsappAutoFollowUp: v })} label="Criar follow-up pela intenção" />
        </div>
        <div className="flex items-center justify-between py-2">
          <div>
            <div className="text-sm font-semibold text-slate-800">IA para respostas ambíguas</div>
            <div className="text-xs text-slate-500">
              Quando nenhuma palavra-chave casa ("manda", "claro", "beleza"), o Gemini decide se é interesse ou preço.
              Recusa e descadastro (LGPD) continuam só por palavra-chave — a IA nunca marca opt-out.
            </div>
          </div>
          <Toggle checked={settings.intentAi} onChange={(v) => void update({ intentAi: v })} label="Classificação de intenção com IA" />
        </div>
      </SettingsCard>

      <OwnerAlertCard />

      <SettingsCard
        id="mcp"
        title="Autopilot (MCP)"
        icon={<Bot className="w-4 h-4 text-amber-600" />}
        open={!collapsedSections.includes('mcp')}
        onToggle={() => toggleSection('mcp')}
      >
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Enriquecer leads automaticamente</div>
            <div className="text-xs text-slate-500">Busca Google Places / CNPJ após prospecção.</div>
          </div>
          <Toggle checked={settings.autopilotAutoEnrich} onChange={(v) => void update({ autopilotAutoEnrich: v })} label="Enriquecer leads do autopilot" />
        </div>
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Quantas análises IA por execução</div>
            <div className="text-xs text-slate-500">0 desliga análise automática; máx 5.</div>
          </div>
          <div className="flex items-center gap-2">
            <input type="range" min={0} max={5} value={settings.autopilotAnalyzeTopN} onChange={(e) => void update({ autopilotAnalyzeTopN: Number(e.target.value) })} className="w-24" />
            <span className="text-sm font-bold text-slate-700 w-6 text-center">{settings.autopilotAnalyzeTopN}</span>
          </div>
        </div>
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800 flex items-center gap-1"><AlertTriangle className="w-3 h-3 text-amber-500" /> Enviar pitches automaticamente</div>
            <div className="text-xs text-amber-600 font-medium">Perigoso: dispara WhatsApp/E-mail sem aprovação humana.</div>
          </div>
          <Toggle checked={settings.autopilotSendPitches} onChange={(v) => void update({ autopilotSendPitches: v })} danger label="Enviar pitches no autopilot" />
        </div>
      </SettingsCard>

      <SettingsCard
        id="cadencia"
        title="Cadência de outbound (D+3 / D+7)"
        icon={<RefreshCw className="w-4 h-4 text-indigo-600" />}
        open={!collapsedSections.includes('cadencia')}
        onToggle={() => toggleSection('cadencia')}
      >
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Permitir recontato automático</div>
            <div className="text-xs text-slate-500">Só toca em quem recebeu a abordagem inicial e não respondeu. Para sozinho em conversa aberta, opt-out, resposta ou 3 tentativas.</div>
          </div>
          <Toggle checked={settings.cadenceEnabled} onChange={(v) => void update({ cadenceEnabled: v })} label="Cadência de outbound D+3/D+7" />
        </div>
        <div className="flex items-center gap-3">
          <label className="text-xs font-bold text-slate-600">Teto de envios da cadência por dia</label>
          <input type="number" min={0} max={200} value={settings.cadenceDailyCap} onChange={(e) => void update({ cadenceDailyCap: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} className="w-20 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm" />
          <span className="text-xs text-slate-500">0 bloqueia envios reais (simulação continua liberada)</span>
        </div>
      </SettingsCard>

      <SettingsCard
        id="humanize"
        title="Humanização do WhatsApp (anti-ban)"
        icon={<MessageCircle className="w-4 h-4 text-emerald-600" />}
        open={!collapsedSections.includes('humanize')}
        onToggle={() => toggleSection('humanize')}
      >
        <div className="flex items-center justify-between py-2 border-b border-slate-100">
          <div>
            <div className="text-sm font-semibold text-slate-800">Simular comportamento humano</div>
            <div className="text-xs text-slate-500">Aplica janela de horário, delay de digitação, pausa entre envios e tetos diários em TODO envio de WhatsApp. Desligado = envia na hora.</div>
          </div>
          <Toggle checked={settings.humanize.enabled} onChange={(v) => void updateHumanize({ enabled: v })} label="Humanização do WhatsApp" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Janela de respostas</div>
            <div className="flex flex-wrap items-center gap-3">
              <NumField label="início" value={settings.humanize.replyStartHour} max={23} suffix="h" onCommit={(v) => void updateHumanize({ replyStartHour: v })} />
              <NumField label="fim" value={settings.humanize.replyEndHour} max={24} suffix="h" onCommit={(v) => void updateHumanize({ replyEndHour: v })} />
            </div>
            <div className="text-xs text-slate-500">Responde quem já está em conversa com você. Vale todos os dias.</div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700 flex items-center justify-between gap-2">
              Janela de prospecção
              <span className="flex items-center gap-2 font-normal text-slate-500">
                só seg–sex
                <Toggle checked={settings.humanize.prospectWeekdaysOnly} onChange={(v) => void updateHumanize({ prospectWeekdaysOnly: v })} label="Prospecção só em dias úteis" />
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <NumField label="início" value={settings.humanize.prospectStartHour} max={23} suffix="h" onCommit={(v) => void updateHumanize({ prospectStartHour: v })} />
              <NumField label="fim" value={settings.humanize.prospectEndHour} max={24} suffix="h" onCommit={(v) => void updateHumanize({ prospectEndHour: v })} />
            </div>
            <div className="text-xs text-slate-500">Primeiro contato e follow-ups da cadência.</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Delay de digitação</div>
            <div className="flex flex-wrap items-center gap-3">
              <NumField label="base" value={settings.humanize.typingBaseMs} max={60000} suffix="ms" onCommit={(v) => void updateHumanize({ typingBaseMs: v })} />
              <NumField label="por caractere" value={settings.humanize.typingPerCharMs} max={500} suffix="ms" onCommit={(v) => void updateHumanize({ typingPerCharMs: v })} />
              <NumField label="teto" value={settings.humanize.typingMaxMs} max={120000} suffix="ms" onCommit={(v) => void updateHumanize({ typingMaxMs: v })} />
            </div>
            <div className="text-xs text-slate-500">Tempo "digitando" antes de cada envio, proporcional ao texto.</div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Pausa entre envios</div>
            <div className="flex flex-wrap items-center gap-3">
              <NumField label="mín" value={settings.humanize.pauseMinSeconds} max={3600} suffix="s" onCommit={(v) => void updateHumanize({ pauseMinSeconds: v })} />
              <NumField label="máx" value={settings.humanize.pauseMaxSeconds} max={3600} suffix="s" onCommit={(v) => void updateHumanize({ pauseMaxSeconds: v })} />
            </div>
            <div className="text-xs text-slate-500">Intervalo sorteado entre uma mensagem e a seguinte (todas as origens).</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Teto diário total</div>
            <div className="flex flex-wrap items-center gap-3">
              <NumField label="mensagens/dia" value={settings.humanize.dailyTotalCap} max={500} onCommit={(v) => void updateHumanize({ dailyTotalCap: v })} />
            </div>
            <div className="text-xs text-slate-500">Soma TUDO que sai do número: respostas, prospecção e cadência.</div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">Teto de contatos novos</div>
            <div className="flex flex-wrap items-center gap-3">
              <NumField label="novos/dia" value={settings.humanize.dailyNewCap} max={500} onCommit={(v) => void updateHumanize({ dailyNewCap: v })} />
            </div>
            <div className="text-xs text-slate-500">Só primeiros contatos (quem nunca recebeu nada nosso).</div>
          </div>
        </div>

        {humanizeStatus && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className={humanizeStatus.enabled ? 'font-bold text-emerald-600' : 'font-bold text-slate-500'}>
              {humanizeStatus.enabled ? 'Humanização ativa' : 'Humanização desligada'}
            </span>
            <span>Enviadas hoje: <b>{humanizeStatus.usage.sentToday}</b> / {settings.humanize.dailyTotalCap}</span>
            <span>Contatos novos hoje: <b>{humanizeStatus.usage.newContactsToday}</b> / {settings.humanize.dailyNewCap}</span>
            <span>Respostas: <b>{humanizeStatus.withinWindow.reply ? 'janela aberta' : 'janela fechada'}</b></span>
            <span>Prospecção: <b>{humanizeStatus.withinWindow.prospect ? 'janela aberta' : 'janela fechada'}</b></span>
            {humanizeStatus.nextSendAt && <span>Próximo envio: <b>{new Date(humanizeStatus.nextSendAt).toLocaleTimeString('pt-BR')}</b></span>}
          </div>
        )}
      </SettingsCard>

      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Database className="w-3 h-3" /> Configurações salvas em <code className="bg-white px-1 rounded border">app_settings</code> e aplicadas em tempo real quando possível.
      </div>
    </div>
  );
};

/**
 * Aviso no WhatsApp do Paulo quando o atendimento automático falha.
 *
 * Sem isso, conversa parada só é descoberta quando o lead já esfriou.
 */
function OwnerAlertCard() {
  const [estado, setEstado] = useState<{
    enabled: boolean;
    phone: string;
    configured: boolean;
    cooldownMinutes: number;
    dailyCap: number;
    sentToday: number;
    recent: { id: string; kind: string; detail: string; leadName?: string; status: string; sentAt: string }[];
  } | null>(null);
  const [telefone, setTelefone] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = async () => {
    try {
      const res = await fetch('/api/alerts/owner');
      const data = await res.json();
      if (data?.success) setEstado(data);
    } catch {
      /* silencioso: é um cartão secundário */
    }
  };

  useEffect(() => {
    void carregar();
  }, []);

  const acao = async (nome: string, url: string, init?: RequestInit) => {
    setOcupado(nome);
    setErro(null);
    setMsg(null);
    try {
      const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
      const data = await res.json();
      if (!res.ok || data?.success === false) throw new Error(data?.error || `falha (${res.status})`);
      setMsg(nome === 'teste' ? 'Teste enviado: confira o WhatsApp.' : 'Aviso atualizado.');
      await carregar();
    } catch (e: any) {
      setErro(e?.message || 'Falha na ação.');
    } finally {
      setOcupado(null);
    }
  };

  return (
    <SettingsCard
      id="owner-alert"
      title="Aviso de falha no WhatsApp"
      icon={<AlertTriangle className="w-4 h-4 text-amber-600" />}
      open
      onToggle={() => undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 py-2 border-b border-slate-100">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-800">Avisar meu WhatsApp quando a Clara travar</div>
          <div className="text-xs text-slate-500">
            Se a IA não escrever a resposta, se o envio falhar ou se o lead ficar sem retorno, chega uma mensagem no seu
            celular com quem ficou esperando. Um aviso por conversa a cada {estado?.cooldownMinutes ?? 15} minutos, no
            máximo {estado?.dailyCap ?? 20} por dia.
          </div>
        </div>
        <Toggle
          checked={estado?.enabled ?? true}
          onChange={(v) => void acao('toggle', '/api/alerts/owner', { method: 'PUT', body: JSON.stringify({ enabled: v }) })}
          label="Avisar no WhatsApp quando o atendimento falhar"
        />
      </div>

      <div className="py-3 border-b border-slate-100 space-y-2">
        <label className="block text-[11.5px] font-semibold text-slate-600">
          Meu número (celular pessoal, não o número do bot)
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            value={telefone}
            onChange={(e) => setTelefone(e.target.value)}
            placeholder={estado?.phone || '+55 61 99999-9999'}
            className="w-56 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            onClick={() => void acao('salvar', '/api/alerts/owner', { method: 'PUT', body: JSON.stringify({ phone: telefone }) })}
            disabled={!telefone.trim() || ocupado === 'salvar'}
            className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            {ocupado === 'salvar' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Salvar número
          </button>
          <button
            onClick={() => void acao('teste', '/api/alerts/owner/test', { method: 'POST' })}
            disabled={!estado?.configured || ocupado === 'teste'}
            className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 disabled:opacity-50"
          >
            {ocupado === 'teste' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Enviar teste
          </button>
        </div>
        {!estado?.configured && (
          <p className="text-xs text-amber-700">Sem número configurado o aviso não sai.</p>
        )}
        {msg && <p className="text-xs text-emerald-700">{msg}</p>}
        {erro && <p className="text-xs text-rose-700">{erro}</p>}
      </div>

      {estado?.recent?.length ? (
        <div className="pt-2">
          <div className="mb-1 text-[11.5px] font-semibold text-slate-600">
            Últimos avisos ({estado.sentToday} hoje)
          </div>
          <ul className="space-y-1">
            {estado.recent.slice(0, 5).map((a) => (
              <li key={a.id} className="flex items-start gap-2 text-xs text-slate-600">
                <span
                  className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                    a.status === 'sent' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {ALERT_LABEL[a.kind] ?? a.kind}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {a.leadName ? `${a.leadName}: ` : ''}
                  {a.detail}
                </span>
                <span className="shrink-0 text-[11px] text-slate-400">
                  {new Date(a.sentAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </SettingsCard>
  );
}
