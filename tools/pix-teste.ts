/**
 * Cobrança de teste: gera o BR Code com valor mínimo para provar o gerador.
 *
 * `npx tsx tools/pix-teste.ts 0.01` → imprime o copia e cola e salva o QR em PNG.
 * O valor não muda a validade do código: se R$ 0,01 cai, o de R$ 150 cai igual.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { getCommercialPolicy } from "../server/services/commercialPolicy";
import { payloadPix, qrPngDoPayload } from "../server/services/pixService";

async function main() {
  const valor = Number(process.argv[2] || 0.01);
  const saida = process.argv[3] || "pix-teste.png";
  const policy = getCommercialPolicy();

  const chave = String(policy.pixKey || "").trim();
  if (!chave) {
    console.error("Sem chave Pix na política: cadastre em Agentes → Empresa.");
    process.exit(1);
  }

  const payload = payloadPix({
    chave,
    nome: policy.companyName || policy.empresa?.nome || policy.pixHolder,
    cidade: policy.empresa?.cidade || "BRASIL",
    valor,
    txid: "TESTE",
  });

  const png = await qrPngDoPayload(payload);
  writeFileSync(saida, png);
  console.log("chave:", chave);
  console.log("titular:", policy.pixHolder);
  console.log("valor:", valor.toFixed(2));
  console.log("copia e cola:", payload);
  console.log("qr:", saida, `(${png.length} bytes)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
