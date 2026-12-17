// The year of birth is asked of young players only: an adult team counts nobody as missing one. Invented names only.
import { beforeEach, describe, expect, it } from "vitest";
import { api, freshDb, loginAs, member, person, season, team } from "./helpers";

let adminCookie: string;

beforeEach(async () => {
  await freshDb();
  await season();
  adminCookie = await loginAs(await person("Ana", { lastName: "Souza", admin: true }));
});

describe("year of birth", () => {
  it("is not missing in an adult team, but in a youth team", async () => {
    const adults = await team("Adultos", "F");
    const youth = await team("M14", "wC");
    await member(await person("Rui", { lastName: "Matos" }), adults);
    await member(await person("Téo", { lastName: "Reis" }), youth);
    expect((await api(`/teams/${adults}`, { cookie: adminCookie })).body).toMatchObject({ adults: true, missingBirthYears: 0 });
    expect((await api(`/teams/${youth}`, { cookie: adminCookie })).body).toMatchObject({ adults: false, missingBirthYears: 1 });
    const persons = (await api("/admin/persons", { cookie: adminCookie })).body.persons as { person: { firstName: string }; teams: { isYouth: boolean }[] }[];
    expect(Object.fromEntries(persons.filter((p) => p.teams.length).map((p) => [p.person.firstName, p.teams[0]!.isYouth]))).toEqual({ Rui: false, Téo: true });
  });
});
