import { describe, expect, it } from "vitest";
import { conferirUf, ufDoEndereco, ufDoTelefone, dddDoTelefone } from "../server/services/leadQuality";

describe("UF do lead — barrar resultado de outro estado", () => {
  it("lê a UF do fim do endereço", () => {
    expect(ufDoEndereco("Av. Pau Brasil, 10 - Águas Claras, Brasília - DF, 71926-000")).toBe("DF");
    expect(ufDoEndereco("R. Campos Sales, 353 - Centro, Guará - SP, 14580-000")).toBe("SP");
    expect(ufDoEndereco("sem endereço")).toBeNull();
  });

  it("lê o DDD", () => {
    expect(dddDoTelefone("(61) 99323-5832")).toBe("61");
    expect(dddDoTelefone("5561993235832")).toBe("61");
    expect(dddDoTelefone("(16) 99334-0203")).toBe("16");
    expect(dddDoTelefone("")).toBeNull();
  });

  it("converte DDD em UF", () => {
    expect(ufDoTelefone("(61) 99323-5832")).toBe("DF");
    expect(ufDoTelefone("(16) 99334-0203")).toBe("SP");
    expect(ufDoTelefone("(63) 99999-9999")).toBe("TO");
    expect(ufDoTelefone("(31) 3333-3333")).toBe("MG");
  });

  it("reprova Guará/SP numa busca do DF", () => {
    const biz = { phone: "(16) 99334-0203", address: "R. Sete de Setembro, 94 - Centro, Guará - SP, 14580-000" };
    const r = conferirUf(biz, "DF");
    expect(r.ok).toBe(false);
  });

  it("aprova Guará/DF de verdade", () => {
    const biz = { phone: "(61) 98153-1621", address: "QE 7, Guará - DF, 71020-000" };
    expect(conferirUf(biz, "DF").ok).toBe(true);
  });

  it("dado ausente passa (no Maps é comum não vir endereço)", () => {
    expect(conferirUf({}, "DF").ok).toBe(true);
    expect(conferirUf({ phone: "" }, "DF").ok).toBe(true);
  });
});
