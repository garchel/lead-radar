import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MeetingsPanel } from './MeetingsPanel';
import { LessonsPanel } from './LessonsPanel';
import { CompanyPanel } from './CompanyPanel';
import { WarmupCard } from './WarmupCard';
import {
  Bot,
  RefreshCw,
  Copy,
  Check,
  AlertCircle,
  Waypoints,
  FileText,
  Inbox,
  Wrench,
  MessageCircle,
  Clock,
  ShieldCheck,
  ArrowRight,
  Plus,
  CalendarDays,
  BrainCircuit,
  Building2,
} from 'lucide-react';

/**
 * Página "Agentes" — perfil de quem trabalha o app.
 *
 * Antes esta tela era um agente por projeto (bot de execução). Agora é o registro dos
 * agentes de atendimento: a Clara hoje, outros depois. O que se vê aqui vem do que RODA:
 * o prompt é lido do job do cron e comparado com o do repositório, e a etapa do funil é
 * a mesma que o servidor calcula para autorizar a próxima ação dela.
 */

interface SecaoDoPrompt {
  titulo: string;
  chars: number;
}

interface EtapaDoPerfil {
  numero: number;
  nome: string;
  objetivo: string;
  gatilho: string;
  proximaAcao: string;
  proibido: string;
}

interface PerfilDeAgente {
  id: string;
  nome: string;
  papel: string;
  empresa: string;
  ativa: boolean;
  canal: { tipo: string; numero: string; instancia: string };
  rotina: string;
  dono: string;
  skills: string[];
  jobId: string | null;
  prompt: {
    emProducao: { chars: number; secoes: SecaoDoPrompt[]; texto: string; origem: string } | null;
    noRepositorio: { chars: number; secoes: SecaoDoPrompt[]; texto: string; caminho: string } | null;
    sincronizados: boolean | null;
  };
  funil: { etapas: EtapaDoPerfil[]; portoes: string[] };
  recebe: Array<{ bloco: string; itens: string[] }>;
  ferramentas: Array<{ metodo: string; rota: string; para: string }>;
  regras: string[];
  numeros: { porStatus: Record<string, number>; mensagens24h: number; aceites: number };
}

const STATUS_ORDEM = ['prospect', 'contacted', 'negotiating', 'em_desenvolvimento', 'closed', 'declined'];

const STATUS_LABEL: Record<string, string> = {
  prospect: 'na fila',
  contacted: 'contatado',
  negotiating: 'negociando',
  em_desenvolvimento: 'em desenvolvimento',
  closed: 'fechado',
  declined: 'recusou',
};

const STATUS_BAR: Record<string, string> = {
  prospect: 'bg-slate-400',
  contacted: 'bg-sky-500',
  negotiating: 'bg-amber-500',
  em_desenvolvimento: 'bg-indigo-500',
  closed: 'bg-emerald-500',
  declined: 'bg-rose-400',
};

type Aba = 'funil' | 'prompt' | 'recebe' | 'experiencias' | 'reunioes' | 'empresa' | 'ferramentas';

const ABAS: Array<{ id: Aba; nome: string; icone: React.ReactNode }> = [
  { id: 'funil', nome: 'Funil', icone: <Waypoints className="w-4 h-4" /> },
  { id: 'prompt', nome: 'Prompt', icone: <FileText className="w-4 h-4" /> },
  { id: 'recebe', nome: 'O que ela recebe', icone: <Inbox className="w-4 h-4" /> },
  { id: 'experiencias', nome: 'Experiências', icone: <BrainCircuit className="w-4 h-4" /> },
  { id: 'reunioes', nome: 'Reuniões', icone: <CalendarDays className="w-4 h-4" /> },
  { id: 'empresa', nome: 'Empresa', icone: <Building2 className="w-4 h-4" /> },
  { id: 'ferramentas', nome: 'Ferramentas', icone: <Wrench className="w-4 h-4" /> },
];

const fmt = (n: number) => n.toLocaleString('pt-BR');

export const AgentProfilePage: React.FC = () => {
  const [perfil, setPerfil] = useState<PerfilDeAgente | null>(null);
  const [agentes, setAgentes] = useState<Array<{ id: string; nome: string; papel: string; ativa: boolean }>>([]);
  const [aba, setAba] = useState<Aba>('funil');
  const [etapaAberta, setEtapaAberta] = useState<number>(1);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const lista = await fetch('/api/agents').then((r) => r.json());
      if (lista.success) setAgentes(lista.agents || []);
      const res = await fetch('/api/agents/clara');
      const data = await res.json();
      if (data.success) setPerfil(data.agent);
      else setErro(data.error || 'Falha ao carregar o perfil.');
    } catch {
      setErro('Falha ao carregar o perfil do agente.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const copiar = async (texto: string, chave: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(chave);
      setTimeout(() => setCopiado(null), 1600);
    } catch {
      setErro('Não consegui copiar para a área de transferência.');
    }
  };

  const totalLeads = useMemo(() => {
    if (!perfil) return 0;
    return Object.values(perfil.numeros.porStatus).reduce<number>((soma, n) => soma + Number(n || 0), 0);
  }, [perfil]);

  if (carregando) {
    return (
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!perfil) {
    return (
      <div className="max-w-3xl mx-auto bg-white border border-rose-200 rounded-xl p-6 flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-rose-500 mt-0.5" />
        <div>
          <h2 className="font-bold text-slate-900">Não consegui carregar o perfil</h2>
          <p className="text-sm text-slate-600 mt-1">{erro || 'Resposta vazia do servidor.'}</p>
          <button onClick={carregar} className="mt-3 text-sm font-semibold text-indigo-600 hover:text-indigo-700">
            Tentar de novo
          </button>
        </div>
      </div>
    );
  }

  const etapa = perfil.funil.etapas.find((e) => e.numero === etapaAberta) || perfil.funil.etapas[0];

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Cabeçalho do agente */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white grid place-items-center text-xl font-black shadow-sm">
              {perfil.nome.charAt(0)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900">{perfil.nome}</h1>
                <span
                  className={`px-2 py-0.5 text-[10.5px] font-bold rounded-full border ${
                    perfil.ativa
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {perfil.ativa ? 'ativa' : 'pausada'}
                </span>
              </div>
              <p className="text-sm text-slate-600">
                {perfil.papel} · {perfil.empresa}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <MessageCircle className="w-3.5 h-3.5" /> {perfil.canal.tipo} {perfil.canal.numero}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> {perfil.rotina}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" /> dono: {perfil.dono}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {agentes.map((a) => (
              <button
                key={a.id}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  a.id === perfil.id
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {a.nome}
              </button>
            ))}
            <span
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-dashed border-slate-300 text-slate-400 inline-flex items-center gap-1"
              title="O registro já aceita outros agentes; a tela entra quando o segundo existir."
            >
              <Plus className="w-3.5 h-3.5" /> novo
            </span>
            <button
              onClick={carregar}
              className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
              title="Recarregar"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Números */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wide">Mensagens 24h</div>
            <div className="text-lg font-bold text-slate-900">{fmt(perfil.numeros.mensagens24h)}</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wide">Aceites registrados</div>
            <div className="text-lg font-bold text-slate-900">{fmt(perfil.numeros.aceites)}</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wide">Leads na base</div>
            <div className="text-lg font-bold text-slate-900">{fmt(totalLeads)}</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wide">Prompt em produção</div>
            <div className="text-lg font-bold text-slate-900">
              {perfil.prompt.emProducao ? `${fmt(perfil.prompt.emProducao.chars)} c` : '—'}
            </div>
          </div>
        </div>

        {erro && (
          <div className="mt-4 flex items-start gap-2 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
            <AlertCircle className="w-4 h-4 mt-0.5" />
            {erro}
          </div>
        )}
      </div>

      <WarmupCard />

      {/* Abas */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2">
        {ABAS.map((a) => (
          <button
            key={a.id}
            onClick={() => setAba(a.id)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold transition ${
              aba === a.id ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {a.icone}
            {a.nome}
          </button>
        ))}
      </div>

      {/* FUNIL */}
      {aba === 'funil' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-slate-900">Funil da conversa</h2>
                <p className="text-sm text-slate-500">
                  A etapa é calculada pelo que já foi dito — não é a impressão dela. Ela recebe só a próxima ação.
                </p>
              </div>
            </div>

            {/* Stepper */}
            <div className="mt-5 flex flex-col lg:flex-row gap-2">
              {perfil.funil.etapas.map((e, i) => {
                const ativa = e.numero === etapaAberta;
                return (
                  <React.Fragment key={e.numero}>
                    <button
                      onClick={() => setEtapaAberta(e.numero)}
                      className={`flex-1 text-left rounded-xl border p-3 transition ${
                        ativa
                          ? 'border-indigo-300 bg-indigo-50/60 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-6 h-6 rounded-full grid place-items-center text-[11px] font-black ${
                            ativa ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {e.numero}
                        </span>
                        <span className="text-sm font-semibold text-slate-800">
                          {e.nome.charAt(0).toUpperCase() + e.nome.slice(1)}
                        </span>
                      </div>
                      <p className="text-[11.5px] text-slate-500 mt-1.5 line-clamp-2">{e.objetivo}</p>
                    </button>
                    {i < perfil.funil.etapas.length - 1 && (
                      <div className="hidden lg:grid place-items-center text-slate-300">
                        <ArrowRight className="w-4 h-4" />
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Detalhe da etapa */}
            <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="bg-slate-50 rounded-lg p-3">
                <div className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide">Avança quando</div>
                <p className="text-sm text-slate-700 mt-1">{etapa.gatilho}</p>
              </div>
              <div className="bg-indigo-50 rounded-lg p-3 border border-indigo-100">
                <div className="text-[10.5px] font-bold text-indigo-600 uppercase tracking-wide">Próxima ação dela</div>
                <p className="text-sm text-indigo-900 mt-1">{etapa.proximaAcao}</p>
              </div>
              <div className="bg-rose-50 rounded-lg p-3 border border-rose-100">
                <div className="text-[10.5px] font-bold text-rose-600 uppercase tracking-wide">Proibido aqui</div>
                <p className="text-sm text-rose-900 mt-1">{etapa.proibido}</p>
              </div>
            </div>
          </div>

          {/* Portões */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
            <h2 className="font-bold text-slate-900">Portões entre etapas</h2>
            <p className="text-sm text-slate-500">O que não pode ser furado, independente da etapa.</p>
            <ul className="mt-3 space-y-2">
              {perfil.funil.portoes.map((p) => (
                <li key={p} className="flex items-start gap-2 text-sm text-slate-700">
                  <ShieldCheck className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />
                  {p}
                </li>
              ))}
            </ul>
          </div>

          {/* Onde os leads estão */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
            <h2 className="font-bold text-slate-900">Onde os leads estão agora</h2>
            <p className="text-sm text-slate-500">Estado no CRM, somando todos os leads da base.</p>
            <div className="mt-4 space-y-2.5">
              {STATUS_ORDEM.filter((s) => perfil.numeros.porStatus[s] !== undefined).map((s) => {
                const n = perfil.numeros.porStatus[s] || 0;
                const pct = totalLeads ? Math.round((n / totalLeads) * 100) : 0;
                return (
                  <div key={s} className="flex items-center gap-3">
                    <div className="w-36 text-xs font-semibold text-slate-600">{STATUS_LABEL[s] || s}</div>
                    <div className="flex-1 h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div className={`h-full ${STATUS_BAR[s] || 'bg-slate-400'}`} style={{ width: `${Math.max(pct, n ? 3 : 0)}%` }} />
                    </div>
                    <div className="w-20 text-right text-xs text-slate-500">
                      {fmt(n)}{' '}
                      <span className="text-slate-400">({n > 0 && pct === 0 ? '<1' : pct}%)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* PROMPT */}
      {aba === 'prompt' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {[
              {
                chave: 'producao',
                titulo: 'Em produção',
                detalhe: 'o que o job do cron executa agora',
                dados: perfil.prompt.emProducao,
              },
              {
                chave: 'repo',
                titulo: 'No repositório',
                detalhe: 'o arquivo versionado',
                dados: perfil.prompt.noRepositorio,
              },
            ].map((bloco) => (
              <div key={bloco.chave} className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-bold text-slate-900">{bloco.titulo}</h2>
                    <p className="text-xs text-slate-500">{bloco.detalhe}</p>
                  </div>
                  {bloco.dados && (
                    <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-slate-100 text-slate-600">
                      {fmt(bloco.dados.chars)} caracteres
                    </span>
                  )}
                </div>

                {bloco.dados ? (
                  <>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {bloco.dados.secoes.map((s) => (
                        <span
                          key={s.titulo}
                          className="px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600"
                          title={`${fmt(s.chars)} caracteres`}
                        >
                          {s.titulo}
                        </span>
                      ))}
                    </div>
                    <button
                      onClick={() => copiar(bloco.dados!.texto, bloco.chave)}
                      className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                    >
                      {copiado === bloco.chave ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiado === bloco.chave ? 'copiado' : 'copiar prompt'}
                    </button>
                  </>
                ) : (
                  <p className="mt-3 text-sm text-slate-500">Não encontrado. O servidor não achou o arquivo/registro.</p>
                )}
              </div>
            ))}
          </div>

          <div
            className={`rounded-xl border p-4 text-sm flex items-start gap-2 ${
              perfil.prompt.sincronizados === true
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : perfil.prompt.sincronizados === false
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-600'
            }`}
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            {perfil.prompt.sincronizados === true &&
              'O que está no ar é exatamente o que está commitado no repositório.'}
            {perfil.prompt.sincronizados === false &&
              'O prompt em produção está DIFERENTE do arquivo do repositório: alguém editou um dos dois e não sincronizou.'}
            {perfil.prompt.sincronizados === null &&
              'Não consegui comparar: falta o prompt em produção ou o arquivo do repositório.'}
          </div>

          {perfil.prompt.emProducao && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-bold text-slate-900 text-sm">Prompt em produção</h2>
                <span className="text-[11px] text-slate-400">somente leitura</span>
              </div>
              <pre className="p-4 text-[12px] leading-relaxed text-slate-700 overflow-auto max-h-[520px] whitespace-pre-wrap font-mono">
                {perfil.prompt.emProducao.texto}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* O QUE ELA RECEBE */}
      {aba === 'recebe' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {perfil.recebe.map((bloco) => (
            <div key={bloco.bloco} className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
              <h2 className="font-bold text-slate-900 text-sm">{bloco.bloco}</h2>
              <ul className="mt-3 space-y-1.5">
                {bloco.itens.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-sm text-slate-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 mt-1.5 shrink-0" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm md:col-span-2">
            <h2 className="font-bold text-slate-900 text-sm">Regras que ela não quebra</h2>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
              {perfil.regras.map((r) => (
                <div key={r} className="flex items-start gap-2 text-sm text-slate-700 bg-slate-50 rounded-lg p-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />
                  {r}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* EXPERIÊNCIAS */}
      {aba === 'experiencias' && <LessonsPanel />}

      {/* REUNIÕES */}
      {aba === 'reunioes' && <MeetingsPanel />}

      {/* EMPRESA */}
      {aba === 'empresa' && <CompanyPanel />}

      {/* FERRAMENTAS */}
      {aba === 'ferramentas' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="font-bold text-slate-900">Ferramentas do app que ela usa</h2>
            <p className="text-sm text-slate-500">
              Endpoints reais: é daqui que saem o cartão de oferta, a cobrança, o contrato e o aceite.
            </p>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 text-[11px] uppercase tracking-wide">
              <tr>
                <th className="text-left font-bold px-5 py-2.5 w-20">Método</th>
                <th className="text-left font-bold px-3 py-2.5">Rota</th>
                <th className="text-left font-bold px-3 py-2.5">Para quê</th>
              </tr>
            </thead>
            <tbody>
              {perfil.ferramentas.map((f) => (
                <tr key={`${f.metodo}-${f.rota}`} className="border-t border-slate-100">
                  <td className="px-5 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                        f.metodo === 'GET' ? 'bg-sky-50 text-sky-700' : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {f.metodo}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[12.5px] text-slate-800">{f.rota}</td>
                  <td className="px-3 py-2.5 text-slate-600">{f.para}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 text-xs text-slate-500 flex items-center gap-2">
            <Bot className="w-4 h-4" />
            Skills carregadas: {perfil.skills.join(', ') || '—'}
            {perfil.jobId && <span className="text-slate-400">· job {perfil.jobId}</span>}
          </div>
        </div>
      )}
    </div>
  );
};
