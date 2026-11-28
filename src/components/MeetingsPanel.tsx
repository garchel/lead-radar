import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Clock,
  Plus,
  AlertCircle,
  Check,
  Copy,
  X,
  FileText,
  Phone,
  Link2,
  UserRound,
} from 'lucide-react';

/**
 * Agenda de reuniões e portfólio.
 *
 * A reunião é kickoff: o normal é existir depois do aceite. Quando ela é marcada sem aceite,
 * a lista avisa — é call de venda, e o Paulo precisa saber disso antes de entrar.
 */

interface Reuniao {
  id: number;
  leadId: string;
  leadNome: string | null;
  tipo: 'kickoff' | 'revisao' | 'previa';
  quando: string;
  duracaoMin: number;
  pauta: string;
  status: 'marcada' | 'feita' | 'cancelada' | 'nao_compareceu';
  canal: 'whatsapp' | 'link';
  lembreteEnviadoEm: string | null;
}

interface Dossie {
  leadId: string;
  nome: string;
  nicho: string;
  cidade: string | null;
  telefone: string | null;
  pacote: string | null;
  valores: { total: number | null; entrada: number | null };
  aceite: { quando: string; frase: string; canal: string } | null;
  oQueElePediu: string[];
  pendencias: string[];
  ultimasMensagens: Array<{ de: 'lead' | 'clara'; texto: string; quando: string }>;
  pauta: string;
  linkDaPagina: string | null;
}

interface CasoDePortfolio {
  id: string;
  empresa: string;
  nicho: string;
  url: string;
  resultado: string;
  noArDesde?: string;
  temPermissao: boolean;
}

const TIPO_LABEL: Record<string, string> = {
  kickoff: 'Kickoff',
  revisao: 'Revisão',
  previa: 'Conversa de venda',
};

const STATUS_CLASSE: Record<string, string> = {
  marcada: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  feita: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  cancelada: 'bg-slate-100 text-slate-600 border-slate-200',
  nao_compareceu: 'bg-rose-50 text-rose-700 border-rose-200',
};

const dataBR = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export const MeetingsPanel: React.FC = () => {
  const [reunioes, setReunioes] = useState<Reuniao[]>([]);
  const [casos, setCasos] = useState<CasoDePortfolio[]>([]);
  const [dossie, setDossie] = useState<Dossie | null>(null);
  const [dossieAberto, setDossieAberto] = useState<number | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);

  // formulário de nova reunião
  const [novoLead, setNovoLead] = useState('');
  const [novoTipo, setNovoTipo] = useState<'kickoff' | 'revisao' | 'previa'>('kickoff');
  const [novoQuando, setNovoQuando] = useState('');
  const [novoMin, setNovoMin] = useState(20);
  const [avisoNovo, setAvisoNovo] = useState<string | null>(null);

  // formulário de portfólio
  const [casoEmpresa, setCasoEmpresa] = useState('');
  const [casoNicho, setCasoNicho] = useState('');
  const [casoUrl, setCasoUrl] = useState('');
  const [casoResultado, setCasoResultado] = useState('');
  const [casoPermissao, setCasoPermissao] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const [r1, r2] = await Promise.all([fetch('/api/meetings').then((r) => r.json()), fetch('/api/portfolio').then((r) => r.json())]);
      if (r1.success) setReunioes(r1.reunioes || []);
      if (r2.success) setCasos(r2.casos || []);
    } catch {
      setErro('Falha ao carregar a agenda.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const abrirDossie = async (id: number) => {
    if (dossieAberto === id) {
      setDossieAberto(null);
      setDossie(null);
      return;
    }
    try {
      const d = await fetch(`/api/meetings/${id}/dossie`).then((r) => r.json());
      if (d.success) {
        setDossie(d.dossie);
        setDossieAberto(id);
      } else setErro(d.error || 'Falha ao montar o dossiê.');
    } catch {
      setErro('Falha ao montar o dossiê.');
    }
  };

  const marcar = async () => {
    setAvisoNovo(null);
    setErro(null);
    if (!novoLead.trim() || !novoQuando) {
      setErro('Informe o lead e a data/hora.');
      return;
    }
    try {
      const res = await fetch('/api/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadId: novoLead.trim(),
          tipo: novoTipo,
          quando: new Date(novoQuando).toISOString(),
          duracaoMin: novoMin,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setErro(data.error || 'Falha ao marcar.');
        return;
      }
      setAvisoNovo(data.aviso || 'Reunião marcada.');
      setNovoLead('');
      setNovoQuando('');
      await carregar();
    } catch {
      setErro('Falha ao marcar a reunião.');
    }
  };

  const mudarStatus = async (id: number, status: string) => {
    await fetch(`/api/meetings/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    carregar();
  };

  const adicionarCaso = async () => {
    setErro(null);
    if (!casoEmpresa.trim() || !casoUrl.trim()) {
      setErro('Caso precisa de empresa e URL.');
      return;
    }
    const res = await fetch('/api/portfolio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        empresa: casoEmpresa.trim(),
        nicho: casoNicho.trim(),
        url: casoUrl.trim(),
        resultado: casoResultado.trim(),
        temPermissao: casoPermissao,
      }),
    });
    const data = await res.json();
    if (data.success) {
      setCasos(data.casos);
      setCasoEmpresa('');
      setCasoNicho('');
      setCasoUrl('');
      setCasoResultado('');
      setCasoPermissao(false);
    } else setErro(data.error || 'Falha ao salvar caso.');
  };

  const copiar = async (texto: string, chave: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(chave);
      setTimeout(() => setCopiado(null), 1500);
    } catch {
      setErro('Não consegui copiar.');
    }
  };

  const marcadas = useMemo(() => reunioes.filter((r) => r.status === 'marcada'), [reunioes]);
  const passadas = useMemo(() => reunioes.filter((r) => r.status !== 'marcada'), [reunioes]);

  if (carregando) {
    return <div className="h-52 bg-white border border-slate-200 rounded-xl animate-pulse" />;
  }

  return (
    <div className="space-y-5">
      {erro && (
        <div className="flex items-start gap-2 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
          <AlertCircle className="w-4 h-4 mt-0.5" /> {erro}
          <button onClick={() => setErro(null)} className="ml-auto text-rose-400 hover:text-rose-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Marcar reunião */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <Plus className="w-4 h-4 text-indigo-600" />
          <h2 className="font-bold text-slate-900">Marcar reunião</h2>
        </div>
        <p className="text-sm text-slate-500 mt-1">
          O normal é depois do aceite. Marcar antes é permitido — a lista avisa quando é call de venda.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 mt-4">
          <input
            value={novoLead}
            onChange={(e) => setNovoLead(e.target.value)}
            placeholder="id do lead"
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
          />
          <select
            value={novoTipo}
            onChange={(e) => setNovoTipo(e.target.value as any)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="kickoff">Kickoff (pós-aceite)</option>
            <option value="revisao">Revisão</option>
            <option value="previa">Conversa de venda</option>
          </select>
          <input
            type="datetime-local"
            value={novoQuando}
            onChange={(e) => setNovoQuando(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
          <select
            value={novoMin}
            onChange={(e) => setNovoMin(Number(e.target.value))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            {[15, 20, 30, 45].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
          <button
            onClick={marcar}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
          >
            Marcar
          </button>
        </div>

        {avisoNovo && (
          <div className="mt-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 mt-0.5" /> {avisoNovo}
          </div>
        )}
      </div>

      {/* Agenda */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-slate-500" />
            <h2 className="font-bold text-slate-900">Marcadas</h2>
          </div>
          <span className="text-xs text-slate-500">{marcadas.length}</span>
        </div>

        {marcadas.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">Nenhuma reunião marcada.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {marcadas.map((r) => (
              <li key={r.id} className="px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2 py-0.5 text-[11px] font-bold rounded-full border ${STATUS_CLASSE[r.status]}`}>
                    {TIPO_LABEL[r.tipo] || r.tipo}
                  </span>
                  <span className="font-semibold text-slate-900 text-sm">{r.leadNome || r.leadId}</span>
                  <span className="text-sm text-slate-600 inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" /> {dataBR(r.quando)} · {r.duracaoMin} min
                  </span>
                  {r.canal === 'link' && (
                    <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                      <Link2 className="w-3 h-3" /> link de agendamento
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      onClick={() => abrirDossie(r.id)}
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1"
                    >
                      <FileText className="w-3.5 h-3.5" /> {dossieAberto === r.id ? 'fechar dossiê' : 'dossiê'}
                    </button>
                    <button
                      onClick={() => mudarStatus(r.id, 'feita')}
                      className="text-xs font-semibold text-emerald-600 hover:text-emerald-700"
                    >
                      feita
                    </button>
                    <button
                      onClick={() => mudarStatus(r.id, 'cancelada')}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-700"
                    >
                      cancelar
                    </button>
                  </div>
                </div>

                {dossieAberto === r.id && dossie && (
                  <div className="mt-3 border border-slate-200 rounded-lg p-4 bg-slate-50/60 space-y-3">
                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
                      <span>
                        <b className="text-slate-800">Nicho:</b> {dossie.nicho || '—'}
                      </span>
                      <span>
                        <b className="text-slate-800">Cidade:</b> {dossie.cidade || '—'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3 h-3" />
                        {dossie.telefone || '—'}
                      </span>
                      {dossie.pacote && (
                        <span>
                          <b className="text-slate-800">Pacote:</b> {dossie.pacote}
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide">Aceite</div>
                      {dossie.aceite ? (
                        <p className="text-sm text-slate-700 mt-0.5">
                          {dataBR(dossie.aceite.quando)} · {dossie.aceite.canal} — <i>“{dossie.aceite.frase}”</i>
                        </p>
                      ) : (
                        <p className="text-sm text-amber-800 mt-0.5">Sem aceite: esta é uma conversa de venda.</p>
                      )}
                    </div>

                    {dossie.oQueElePediu.length > 0 && (
                      <div>
                        <div className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide">O que ele pediu</div>
                        <ul className="mt-1 space-y-0.5">
                          {dossie.oQueElePediu.map((p) => (
                            <li key={p} className="text-sm text-slate-700">
                              • {p}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div>
                      <div className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide">Pauta</div>
                      <pre className="mt-1 text-[12.5px] text-slate-700 whitespace-pre-wrap font-sans">{dossie.pauta}</pre>
                    </div>

                    <div>
                      <div className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide">Pendências</div>
                      <ul className="mt-1 space-y-0.5">
                        {dossie.pendencias.map((p) => (
                          <li key={p} className="text-sm text-amber-900">
                            • {p}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <div className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wide">
                          Últimas mensagens
                        </div>
                        <button
                          onClick={() =>
                            copiar(
                              dossie.ultimasMensagens
                                .map((m) => `${m.de === 'lead' ? 'LEAD' : 'CLARA'}: ${m.texto}`)
                                .join('\n'),
                              `dossie-${r.id}`,
                            )
                          }
                          className="text-[11px] font-semibold text-indigo-600 inline-flex items-center gap-1"
                        >
                          {copiado === `dossie-${r.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          copiar
                        </button>
                      </div>
                      <ul className="mt-1 space-y-1 max-h-48 overflow-auto pr-1">
                        {dossie.ultimasMensagens.map((m, i) => (
                          <li key={i} className="text-[12.5px] text-slate-700">
                            <span
                              className={`font-bold mr-1 ${m.de === 'lead' ? 'text-slate-900' : 'text-indigo-600'}`}
                            >
                              {m.de === 'lead' ? 'LEAD' : 'CLARA'}:
                            </span>
                            {m.texto}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {passadas.length > 0 && (
          <>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 uppercase tracking-wide">
              Histórico
            </div>
            <ul className="divide-y divide-slate-100">
              {passadas.map((r) => (
                <li key={r.id} className="px-5 py-2.5 flex items-center gap-2 text-sm">
                  <span className={`px-2 py-0.5 text-[11px] font-bold rounded-full border ${STATUS_CLASSE[r.status]}`}>
                    {r.status.replace('_', ' ')}
                  </span>
                  <span className="text-slate-800">{r.leadNome || r.leadId}</span>
                  <span className="text-slate-500">{dataBR(r.quando)}</span>
                  <span className="text-slate-400 ml-auto">{TIPO_LABEL[r.tipo] || r.tipo}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {/* Portfólio */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <UserRound className="w-4 h-4 text-slate-500" />
            <h2 className="font-bold text-slate-900">Portfólio</h2>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Só caso com permissão entra na conversa. A Clara mostra 2, do nicho do lead, e nunca antes da prévia.
          </p>
        </div>

        {casos.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {casos.map((c) => (
              <li key={c.id} className="px-5 py-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-semibold text-slate-900">{c.empresa}</span>
                <span className="text-slate-500">{c.nicho || '—'}</span>
                <a href={c.url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline text-xs">
                  {c.url.replace(/^https?:\/\//, '')}
                </a>
                {c.resultado && <span className="text-slate-600 text-xs">{c.resultado}</span>}
                <span
                  className={`ml-auto px-2 py-0.5 text-[11px] font-bold rounded-full border ${
                    c.temPermissao
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  {c.temPermissao ? 'pode mostrar' : 'sem permissão'}
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className="px-5 py-4 border-t border-slate-200 bg-slate-50/60">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <input
              value={casoEmpresa}
              onChange={(e) => setCasoEmpresa(e.target.value)}
              placeholder="empresa"
              className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            />
            <input
              value={casoNicho}
              onChange={(e) => setCasoNicho(e.target.value)}
              placeholder="nicho"
              className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            />
            <input
              value={casoUrl}
              onChange={(e) => setCasoUrl(e.target.value)}
              placeholder="https://…"
              className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            />
            <input
              value={casoResultado}
              onChange={(e) => setCasoResultado(e.target.value)}
              placeholder="resultado (ex: contato pelo botão desde março)"
              className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            />
            <button
              onClick={adicionarCaso}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
            >
              Adicionar
            </button>
          </div>
          <label className="mt-2.5 inline-flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={casoPermissao}
              onChange={(e) => setCasoPermissao(e.target.checked)}
              className="rounded border-slate-300"
            />
            tenho permissão do cliente para mostrar nome e link
          </label>
        </div>
      </div>
    </div>
  );
};
