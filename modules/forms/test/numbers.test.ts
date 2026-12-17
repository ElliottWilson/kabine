// CPF and phone numbers in a form: checked, and stored the same way however they were typed. Invented numbers only.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { formatPhone } from "../../../shared/phone";
import { saveClub } from "../../../worker/domain/club";
import { api, freshDb, loginAs, member, person, season, team } from "../../../test/helpers";
import { formatCpf, isCpf } from "../shared/cpf";
import type { FieldDef } from "../types";

const FIELDS: FieldDef[] = [
  { key: "cpf", type: "cpf", label: "CPF", oneOf: "id", required: true },
  { key: "passport", type: "text", label: "Passaporte", oneOf: "id", required: true },
  { key: "phone", type: "phone", label: "Telefone", required: true },
];

describe("CPF", () => {
  it("checks the digits, not only their number", () => {
    for (const ok of ["529.982.247-25", "52998224725", "529 982 247 25", "111.444.777-35"]) expect(isCpf(ok)).toBe(true);
    for (const bad of ["529.982.247-26", "529.982.247-35", "111.111.111-11", "5299822472", "529982247255", "abc", "", null]) expect(isCpf(bad)).toBe(false);
  });

  it("writes dots and dash while typing", () => {
    expect(["5", "529", "5299", "5299822", "529982247", "5299822472", "52998224725", "529982247259"].map(formatCpf)).toEqual([
      "5",
      "529",
      "529.9",
      "529.982.2",
      "529.982.247",
      "529.982.247-2",
      "529.982.247-25",
      "529.982.247-25",
    ]);
  });
});

describe("phone numbers", () => {
  it("one form for Brazilian numbers; foreign ones with +", () => {
    for (const typed of ["21999991234", "(21) 99999-1234", "021 99999 1234", "+55 21 99999-1234", "5521999991234", "0055 21 999991234"]) expect(formatPhone(typed, "BR")).toBe("+55 21 99999-1234");
    expect(formatPhone("(21) 2555-1234", "BR")).toBe("+55 21 2555-1234");
    // Area code 55 (Rio Grande do Sul) is not mistaken for the calling code
    expect(formatPhone("55 99999-1234", "BR")).toBe("+55 55 99999-1234");
    expect(formatPhone("+44 7911 123456", "BR")).toBe("+447911123456");
    // Without area code, without the 9 of a mobile number, too short, letters
    for (const bad of ["99999-1234", "21 9999-1234", "12345", "abc", "+55 21 99999"]) expect(formatPhone(bad, "BR")).toBeNull();
    expect(formatPhone("0151 12345678", "DE")).toBe("+4915112345678");
  });
});

describe("in a form", () => {
  let form: number;
  let rui: number;
  let cookie: string;
  const save = (answers: Record<string, unknown>) => api(`/forms/${form}/people/${rui}`, { method: "PUT", cookie, body: { answers } });

  beforeEach(async () => {
    await freshDb();
    await season();
    await saveClub(env.DB, { country: "BR", modules: { ...DEFAULT_MODULES, forms: true } });
    const squad = await team("Adultos", "Adults");
    const adminCookie = await loginAs(await person("Rita", { admin: true }));
    rui = await person("Rui", { lastName: "Matos" });
    await member(rui, squad);
    cookie = await loginAs(rui);
    form = (await api("/forms/admin", { cookie: adminCookie, body: { title: "Inscrição" } })).body.id;
    expect((await api(`/forms/admin/${form}`, { method: "PUT", cookie: adminCookie, body: { title: "Inscrição", fields: FIELDS, teamIds: null, dueOn: null, isOpen: true } })).status).toBe(200);
  });

  it("stores them the same way for everyone", async () => {
    expect((await save({ cpf: "52998224725", phone: "(21)999991234" })).body.answers).toEqual({ cpf: "529.982.247-25", phone: "+55 21 99999-1234" });
  });

  it("refuses a wrong number and names the question, also when another answer would do", async () => {
    for (const [answers, label] of [
      [{ cpf: "529.982.247-26", phone: "21999991234" }, "CPF"],
      [{ cpf: "529.982.247-26", passport: "AB123456", phone: "21999991234" }, "CPF"],
      [{ cpf: "529.982.247-25", phone: "99999-1234" }, "Telefone"],
    ] as const) {
      const res = await save(answers);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("wrong_number");
      expect(res.body.error.message).toContain(label);
    }
    // A passport instead of the CPF is fine
    expect((await save({ passport: "AB123456", phone: "21999991234" })).status).toBe(200);
  });
});
