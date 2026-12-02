/**
 * Busca empresas em locais específicos e salva no banco.
 *
 * Existe porque a rotação escolhe cidade e categoria sozinha; quando é preciso buscar em
 * lugares exatos (regiões do DF, por exemplo) não há como pedir isso pela rotação.
 * Cada busca consome 1 crédito do SerpAPI.
 *
 *   npx tsx tools/buscar.ts "Taguatinga|DF|Clínica Odontológica" "Águas Claras|DF|Estética & Saúde"
 */
import "dotenv/config";
import { upsertLead, markCitySearched, ensureCitiesLoaded, pickNextCities } from "../server/store/db";
import type { StoredLead } from "../server/store/types";
import { searchBusinesses } from "../server/services/prospectingService";
import { passesQualityGate } from "../server/services/leadQuality";
import { buildStableLeadId } from "../server/services/leadIdentity";
import { validateLeadsWhatsApp } from "../server/services/whatsappValidationService";

async function main() {
  const alvos = process.argv.slice(2);
  if (alvos.length === 0) {
    console.error('Uso: npx tsx tools/buscar.ts "Cidade|UF|Categoria" ...');
    process.exit(1);
  }
  ensureCitiesLoaded();

  for (const alvo of alvos) {
    const [local, uf, categoria] = alvo.split("|");
    // "Guará, DF" desambigua (existe Guará no DF e em SP); a busca usa o nome completo,
    // mas a fila de cidades só conhece "Guará".
    const cidade = String(local || "").replace(/,\s*[A-Za-z]{2}$/, "").trim();
    if (!cidade || !uf || !categoria) {
      console.error(`Alvo inválido: "${alvo}" (esperado Cidade|UF|Categoria)`);
      continue;
    }

    console.log(`\n=== ${cidade}/${uf} · ${categoria} ===`);
    const resultado = await searchBusinesses({
      location: local || cidade,
      state: uf,
      category: categoria,
      filterNoWebsiteOnly: false,
      provider: "serpapi",
    });

    let salvos = 0;
    let rejeitados = 0;
    const ids: string[] = [];
    for (const biz of resultado.businesses as any[]) {
      const gate = passesQualityGate(biz, { skipWithWebsite: true, minRating: 4, requireAnyReview: true, expectedUf: uf });
      if (!gate.ok) {
        rejeitados += 1;
        continue;
      }
      const lead: StoredLead = {
        id: buildStableLeadId(biz),
        name: biz.name,
        category: biz.category,
        address: biz.address,
        neighborhood: biz.neighborhood,
        city: String(biz.city || cidade).replace(/,\s*[A-Za-z]{2}$/, "").trim(),
        state: (biz.state || uf).toUpperCase(),
        phone: biz.phone,
        rating: biz.rating,
        reviewsCount: biz.reviewsCount,
        websiteStatus: biz.websiteStatus,
        googlePlaceId: biz.googlePlaceId,
        websiteUrl: biz.websiteUrl,
        instagramHandle: biz.instagramHandle,
        lat: biz.lat,
        lng: biz.lng,
        opportunityScore: biz.opportunityScore,
        opportunityLevel: biz.opportunityLevel,
        estimatedValue: biz.estimatedValue,
        keyInsights: biz.keyInsights,
        pipelineStatus: "prospect",
        savedAt: new Date().toISOString(),
        searchCategory: categoria,
      };
      upsertLead(lead, { preserveInteraction: true });
      ids.push(lead.id);
      salvos += 1;
    }

    console.log(`encontrados: ${resultado.businesses.length} · salvos: ${salvos} · barrados: ${rejeitados}`);

    if (ids.length > 0) {
      try {
        const v = await validateLeadsWhatsApp(ids, { limit: 40 });
        console.log(`whatsapp validado: ${JSON.stringify(v).slice(0, 160)}`);
      } catch (e: any) {
        console.log(`validação de WhatsApp falhou (segue): ${e?.message || e}`);
      }
    }

    const city = pickNextCities(50, { uf }).find((c) => c.name.toLowerCase() === cidade.toLowerCase());
    if (city) markCitySearched(city.ibgeCode);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
