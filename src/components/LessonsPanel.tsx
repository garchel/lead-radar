import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, Brain, Sparkles, Plus, X, Ban } from 'lucide-react';

/**
 * Banco de experiências da Clara.
 *
 * A conversa crua não vira prompt: o sistema PROPÕE (par situação → resposta + desfecho) e
 * o Paulo aprova. Só o aprovado entra na cabeça dela.
 */

interface Experiencia {
  id: number;
  tipo: 'venceu' | 'travou' | 'objecao' | 'frase';
  nicho: string;
  estagio: string;
  situacao: string;
  resposta: string;
  resultado: 'fechou' | 'avancou' | 'esfriou' | 'ignorou';
  fonteLead: string | null;
  fonteData: string | null;
  status: 'sugerida' | 'aprovada' | 'recusada';
  motivo: string;
  criadoEm: string;
  usos: number;
}

type Filtro = 'sugerida' | 'aprovada' | 'recusada';

const RESULTADO_CLASSE: Record<string, string> = {
  fechou: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  avancou: 'bg-sky-50 text-sky-700 border-sky-200',
  esfriou: 'bg-amber-50 text-amber-800 border-amber-200',
  ignorou: 'bg-slate-100 text-slate-600 border-slate-200',
};

const RESULTADO_LABEL: Record<string, string> = {
  fechou: 'fechou',
  avancou: 'a conversa andou',
  esfriou: 'parou',
  ignorou: 'ignorou',
};

export const LessonsPanel: React.FC = () => {
  const [filtro, setFiltro] = useState<Filtro>('sugerida');
  const [itens, setItens] = useState<Experiencia[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [propondo, setPropondo] = useState(false);
  const [resultadoProposta, setResultadoProposta] = useState<string | null>(null);
  const [coleta, setColeta] = useState<{ ligada: boolean; desde: string | null; explicacao: string } | null>(null);

  const [situacao, setSituacao] = useState('');
  const [resposta, setResposta] = useState('');
  const [nicho, setNicho] = useState('');
  const [tipo, setTipo] = useState<'venceu' | 'objecao' | 'travou' | 'frase'>('venceu');
  const [resultado, setResultado] = useState<'fechou' | 'avancou' | 'esfriou'>('avancou');

  const carregar = useCallback(async (f: Filtro) => {
    setCarregando(true);
    setErro(null);
    try {
      const d = await fetch(`/api/experiencias?status=${f}`).then((r) => r.json());
      if (d.success) setItens(d.experiencias || []);
      else setErro(d.error || 'Falha ao carregar.');
    } catch {
      setErro('Falha ao carregar as experiências.');
    } finally {
      setCarregando(false);
    }
  }, []);

  const carregarColeta = useCallback(async () => {
    try {
      const d = await fetch('/api/experiencias/coleta').then((r) => r.json());
      if (d.success) setColeta({ ligada: d.ligada, desde: d.desde, explicacao: d.explicacao });
    } catch {
      /* silencioso: não vale quebrar a tela por isso */
    }
  }, []);

  useEffect(() => {
    carregar(filtro);
  }, [filtro, carregar]);

  useEffect(() => {
    carregarColeta();
  }, [carregarColeta]);

  const alternarColeta = async (ligar: boolean) => {
    await fetch('/api/experiencias/coleta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ligar, desde: new Date().toISOString() }),
    });
    await carregarColeta();
    setResultadoProposta(
      ligar
        ? 'Coleta ligada a partir de agora. Só conversa nova vira experiência.'
        : 'Coleta desligada. Nada das conversas atuais entra como experiência.',
    );
  };

  const propor = async () => {
    setPropondo(true);
    setResultadoProposta(null);
    setErro(null);
    try {
      const d = await fetch('/api/experiencias/propor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leads: 25 }),
      }).then((r) => r.json());
      if (d.success) {
        setResultadoProposta(
          d.criadas.length === 0
            ? d.motivo || 'Nenhuma conversa nova para aprender.'
            : `${d.criadas.length} experiência(s) nova(s) em ${d.leads} conversa(s).`,
        );
        setFiltro('sugerida');
        await carregar('sugerida');
      } else setErro(d.error || 'Falha ao propor.');
    } catch {
      setErro('Falha ao propor experiências.');
    } finally {
      setPropondo(false);
    }
  };

  const decidir = async (id: number, status: 'aprovada' | 'recusada') => {
    await fetch(`/api/experiencias/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    carregar(filtro);
  };

  const criar = async () => {
    setErro(null);
    if (situacao.trim().length < 3 || resposta.trim().length < 3) {
      setErro('Escreva a situação e a resposta.');
      return;
    }
    const d = await fetch('/api/experiencias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ situacao, resposta, nicho, tipo, resultado }),
    }).then((r) => r.json());
    if (d.success) {
      setSituacao('');
      setResposta('');
      setNicho('');
      setFiltro('aprovada');
      await carregar('aprovada');
    } else setErro(d.error || 'Falha ao criar.');
  };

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

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-indigo-600" />
            <h2 className="font-bold text-slate-900">Experiências da Clara</h2>
          </div>
          <span className="text-xs text-slate-500">
            O que ela viveu em conversa real — só o que você aprovar entra no prompt.
          </span>
          <button
            onClick={propor}
            disabled={propondo}
            className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60"
          >
            <Sparkles className="w-4 h-4" />
            {propondo ? 'Lendo conversas…' : 'Propor a partir das conversas'}
          </button>
        </div>

        {coleta && (
          <div
            className={`mt-3 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm ${
              coleta.ligada
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <Brain className="w-4 h-4 shrink-0" />
            <span>{coleta.explicacao}</span>
            <button
              onClick={() => alternarColeta(!coleta.ligada)}
              className={`ml-auto px-3 py-1.5 rounded-lg text-xs font-bold ${
                coleta.ligada
                  ? 'bg-white border border-amber-300 text-amber-900 hover:bg-amber-100'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
              }`}
            >
              {coleta.ligada ? 'pausar coleta' : 'começar a coletar de verdade'}
            </button>
          </div>
        )}

        {resultadoProposta && (
          <p className="mt-3 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
            {resultadoProposta}
          </p>
        )}

        <div className="mt-4 flex items-center gap-1.5">
          {(['sugerida', 'aprovada', 'recusada'] as Filtro[]).map((f) => (
            <button
              key={f}
              onClick={() => setFiltro(f)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                filtro === f
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {f === 'sugerida' ? 'sugeridas' : f === 'aprovada' ? 'aprovadas' : 'recusadas'}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        {carregando ? (
          <div className="h-32 animate-pulse" />
        ) : itens.length === 0 ? (
          <p className="px-5 py-8 text-sm text-slate-500">
            {filtro === 'sugerida'
              ? 'Nenhuma sugestão. Clique em “Propor a partir das conversas”.'
              : `Nada ${filtro === 'aprovada' ? 'aprovado' : 'recusado'} ainda.`}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {itens.map((e) => (
              <li key={e.id} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className={`px-2 py-0.5 rounded-full border font-bold ${RESULTADO_CLASSE[e.resultado]}`}>
                    {RESULTADO_LABEL[e.resultado]}
                  </span>
                  <span className="px-2 py-0.5 rounded-full border border-slate-200 text-slate-600 font-semibold">
                    {e.tipo}
                  </span>
                  {e.nicho && <span className="text-slate-500">{e.nicho}</span>}
                  {e.estagio && <span className="text-slate-400">· {e.estagio}</span>}
                  {e.usos > 0 && <span className="text-slate-400">· usada {e.usos}x</span>}
                </div>

                <p className="mt-2 text-sm text-slate-900">
                  <span className="font-semibold text-slate-500">Ele disse:</span> “{e.situacao}”
                </p>
                <p className="mt-1 text-sm text-slate-700">
                  <span className="font-semibold text-slate-500">Clara respondeu:</span> “{e.resposta}”
                </p>
                {e.motivo && <p className="mt-1 text-xs text-slate-500">Base: {e.motivo}.</p>}

                {e.status === 'sugerida' && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      onClick={() => decidir(e.id, 'aprovada')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                    >
                      <Check className="w-3.5 h-3.5" /> aprovar
                    </button>
                    <button
                      onClick={() => decidir(e.id, 'recusada')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50"
                    >
                      <Ban className="w-3.5 h-3.5" /> recusar
                    </button>
                  </div>
                )}
                {e.status === 'aprovada' && (
                  <button
                    onClick={() => decidir(e.id, 'recusada')}
                    className="mt-2.5 text-xs font-semibold text-slate-500 hover:text-rose-600"
                  >
                    tirar do prompt
                  </button>
                )}
                {e.status === 'recusada' && (
                  <button
                    onClick={() => decidir(e.id, 'aprovada')}
                    className="mt-2.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    aprovar
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <Plus className="w-4 h-4 text-slate-500" />
          <h3 className="font-bold text-slate-900 text-sm">Cadastrar experiência (entra já aprovada)</h3>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 mt-3">
          <textarea
            value={situacao}
            onChange={(e) => setSituacao(e.target.value)}
            placeholder="O que o cliente disse (ex: achei caro, tem como ser menos?)"
            rows={2}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
          <textarea
            value={resposta}
            onChange={(e) => setResposta(e.target.value)}
            placeholder="O que a Clara deve responder"
            rows={2}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 mt-2.5">
          <input
            value={nicho}
            onChange={(e) => setNicho(e.target.value)}
            placeholder="nicho"
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
          <select
            value={tipo}
            onChange={(e) => setTipo(e.target.value as any)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="venceu">venceu</option>
            <option value="objecao">objeção</option>
            <option value="travou">travou</option>
            <option value="frase">frase</option>
          </select>
          <select
            value={resultado}
            onChange={(e) => setResultado(e.target.value as any)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="fechou">fechou</option>
            <option value="avancou">a conversa andou</option>
            <option value="esfriou">parou</option>
          </select>
          <button
            onClick={criar}
            className="col-span-2 lg:col-span-1 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
          >
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
};
