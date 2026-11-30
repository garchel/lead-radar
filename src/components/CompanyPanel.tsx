import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Building2, CheckCircle2, Circle, Copy, Check, Save, X, QrCode } from 'lucide-react';

/**
 * Empresa: os dados que saem no contrato e na cobrança.
 *
 * Enquanto não houver CNPJ, vende-se como pessoa física — o campo vira CPF e o contrato
 * continua válido (CC art. 107: entre particulares a forma é livre). O que não pode é
 * contrato sair com "CPF ou CNPJ: —" para o cliente assinar.
 */

interface Empresa {
  tipo: 'pf' | 'pj';
  nome: string;
  documento: string;
  endereco: string;
  email: string;
  telefone: string;
  cidade: string;
}

interface Policy {
  companyName: string;
  empresa?: Empresa;
  pixKey?: string;
  pixHolder?: string;
  deliveryDays?: [number, number];
  entradaFixa?: number;
}

const VAZIO: Empresa = { tipo: 'pf', nome: '', documento: '', endereco: '', email: '', telefone: '', cidade: '' };

const soDigitos = (v: string) => v.replace(/\D/g, '');

const CAMPOS: Array<{ chave: keyof Empresa; rotulo: string; dica: string; tipo?: string }> = [
  { chave: 'nome', rotulo: 'Nome completo', dica: 'como vai no contrato' },
  { chave: 'documento', rotulo: 'CPF', dica: 'só números' },
  { chave: 'cidade', rotulo: 'Cidade', dica: 'onde você atende' },
  { chave: 'telefone', rotulo: 'Telefone', dica: 'com DDD' },
  { chave: 'email', rotulo: 'E-mail', dica: 'contato@…' },
  { chave: 'endereco', rotulo: 'Endereço', dica: 'rua, número, bairro' },
];

export const CompanyPanel: React.FC = () => {
  const [empresa, setEmpresa] = useState<Empresa>(VAZIO);
  const [pixKey, setPixKey] = useState('');
  const [pixHolder, setPixHolder] = useState('');
  const [salvo, setSalvo] = useState(false);
  const [cobrancas, setCobrancas] = useState<Record<string, { valor: number; brcode: string; aviso?: string }>>({});
  const [copiado, setCopiado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    try {
      const d = await fetch('/api/agent/policy').then((r) => r.json());
      const p: Policy = d.policy || d;
      setEmpresa({ ...VAZIO, ...(p.empresa || {}) });
      setPixKey(p.pixKey || '');
      setPixHolder(p.pixHolder || '');
    } catch {
      setErro('Falha ao carregar os dados da empresa.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const carregarCobrancas = useCallback(async () => {
    try {
      const pacotes = ['essencial', 'profissional'];
      const pares = await Promise.all(
        pacotes.map((p) => fetch(`/api/agent/cobranca?pacote=${p}`).then((r) => r.json()).catch(() => null)),
      );
      const mapa: Record<string, { valor: number; brcode: string; aviso?: string }> = {};
      pares.forEach((d, i) => {
        if (!d?.success) return;
        mapa[pacotes[i]] = {
          valor: d.cobranca?.valor ?? d.parcelas?.[0]?.valor ?? 0,
          brcode: d.cobranca?.brcode || '',
          aviso: d.cobranca?.aviso,
        };
      });
      setCobrancas(mapa);
    } catch {
      /* silencioso */
    }
  }, []);

  useEffect(() => {
    carregarCobrancas();
  }, [carregarCobrancas]);

  const copiar = async (texto: string, chave: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(chave);
      setTimeout(() => setCopiado(null), 1500);
    } catch {
      setErro('Não consegui copiar. Selecione o texto manualmente.');
    }
  };

  const salvar = async () => {
    setErro(null);
    setSalvo(false);
    try {
      const res = await fetch('/api/agent/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          empresa: { ...empresa, documento: soDigitos(empresa.documento) },
          pixKey: pixKey.trim(),
          pixHolder: pixHolder.trim(),
        }),
      });
      const d = await res.json();
      if (!d.success) {
        setErro(d.error || 'Falha ao salvar.');
        return;
      }
      setSalvo(true);
      setTimeout(() => setSalvo(false), 2500);
      await carregar();
      await carregarCobrancas();
    } catch {
      setErro('Falha ao salvar.');
    }
  };

  const temDocumento = soDigitos(empresa.documento).length >= 11;
  const temPix = pixKey.trim().length > 3;
  const itens = [
    { ok: empresa.nome.trim().length > 4, texto: 'Seu nome no contrato' },
    { ok: temDocumento, texto: 'CPF (ou CNPJ, quando abrir)' },
    { ok: empresa.endereco.trim().length > 8, texto: 'Endereço no contrato' },
    { ok: /@/.test(empresa.email), texto: 'E-mail de contato' },
    { ok: temPix, texto: 'Chave Pix real (sem ela, a cobrança sai sem chave)' },
    { ok: pixHolder.trim().length > 2, texto: 'Nome do titular da chave Pix' },
  ];
  const prontos = itens.filter((i) => i.ok).length;

  if (carregando) return <div className="h-52 bg-white border border-slate-200 rounded-xl animate-pulse" />;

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
        <div className="flex flex-wrap items-center gap-2">
          <Building2 className="w-4 h-4 text-indigo-600" />
          <h2 className="font-bold text-slate-900">Empresa</h2>
          <span className="text-xs text-slate-500">é isto que vai no contrato e na cobrança</span>
          <span
            className={`ml-auto px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              prontos === itens.length
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {prontos}/{itens.length} prontos para vender
          </span>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            onClick={() => setEmpresa({ ...empresa, tipo: 'pf' })}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
              empresa.tipo === 'pf' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
            }`}
          >
            pessoa física (CPF)
          </button>
          <button
            onClick={() => setEmpresa({ ...empresa, tipo: 'pj' })}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
              empresa.tipo === 'pj' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
            }`}
          >
            empresa (CNPJ)
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
          {CAMPOS.map((c) => (
            <label key={c.chave} className="block">
              <span className="text-[11px] font-semibold text-slate-600">
                {c.chave === 'documento' ? (empresa.tipo === 'pj' ? 'CNPJ' : 'CPF') : c.rotulo}
              </span>
              <input
                value={empresa[c.chave] as string}
                onChange={(e) => setEmpresa({ ...empresa, [c.chave]: e.target.value })}
                placeholder={c.dica}
                className="mt-0.5 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </label>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
          <label className="block">
            <span className="text-[11px] font-semibold text-slate-600">Chave Pix (CPF, celular ou e-mail)</span>
            <input
              value={pixKey}
              onChange={(e) => setPixKey(e.target.value)}
              placeholder="a chave que o cliente vai pagar"
              className="mt-0.5 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold text-slate-600">Titular da chave</span>
            <input
              value={pixHolder}
              onChange={(e) => setPixHolder(e.target.value)}
              placeholder="nome que aparece no banco do cliente"
              className="mt-0.5 w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </label>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <button
            onClick={salvar}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
          >
            <Save className="w-4 h-4" /> Salvar
          </button>
          {salvo && <span className="text-sm text-emerald-700 font-semibold">Salvo.</span>}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <QrCode className="w-4 h-4 text-indigo-600" />
          <h3 className="font-bold text-slate-900 text-sm">Cobrança da entrada</h3>
          <span className="text-xs text-slate-500">
            o cliente lê o QR ou copia o código — os dois são o mesmo Pix
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
          {(['essencial', 'profissional'] as const).map((pacote) => {
            const c = cobrancas[pacote];
            if (!c) return null;
            if (!c.brcode) {
              return (
                <div key={pacote} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <b className="capitalize">{pacote}</b>: {c.aviso || 'sem chave Pix cadastrada'}
                </div>
              );
            }
            return (
              <div key={pacote} className="rounded-lg border border-slate-200 p-3 flex gap-3 items-start">
                <img
                  src={`/api/pix/qr.png?pacote=${pacote}&t=${salvo ? 'novo' : 'atual'}`}
                  alt={`QR Pix da entrada do pacote ${pacote}`}
                  className="w-28 h-28 rounded border border-slate-200 bg-white"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-600 capitalize">{pacote}</div>
                  <div className="text-lg font-bold text-slate-900">
                    R$ {c.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                  </div>
                  <div className="text-[11px] text-slate-500">entrada, abatida do total</div>
                  <button
                    onClick={() => copiar(c.brcode, pacote)}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                  >
                    {copiado === pacote ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiado === pacote ? 'copiado' : 'copiar código'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <h3 className="font-bold text-slate-900 text-sm">O que falta para vender</h3>
        <ul className="mt-3 space-y-2">
          {itens.map((i) => (
            <li key={i.texto} className="flex items-center gap-2 text-sm">
              {i.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              ) : (
                <Circle className="w-4 h-4 text-slate-300" />
              )}
              <span className={i.ok ? 'text-slate-500 line-through' : 'text-slate-800'}>{i.texto}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-slate-500">
          Sem chave Pix cadastrada, a Clara não passa chave nenhuma ao cliente — nunca uma chave inventada. O
          contrato sai com CPF e nome que estiverem aqui.
        </p>
      </div>
    </div>
  );
};
