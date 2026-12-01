// Rugby profile: a new team starts with the squad of a rugby match sheet; other sports keep 20. Names invented.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultMaxSquad, SPORTS, venueOf } from "../shared/sports";
import { saveClub } from "../worker/domain/club";
import { api, freshDb, loginAs, one, person, season } from "./helpers";

describe("rugby profile", () => {
  let adminCookie: string;

  beforeEach(async () => {
    await freshDb();
    await season();
    adminCookie = await loginAs(await person("Ana", { admin: true }));
  });

  it("is played on a pitch with 23 players on the match sheet, in Portuguese too", () => {
    expect(SPORTS.rugby.name.pt).toBe("Rugby");
    expect(venueOf("rugby")).toBe("pitch");
    expect(defaultMaxSquad("rugby")).toBe(23);
    expect(defaultMaxSquad("handball")).toBe(20);
    expect(defaultMaxSquad("unknown")).toBe(20);
  });

  it("new teams of a rugby club start with 23, of other clubs with 20", async () => {
    await saveClub(env.DB, { sport: "rugby" });
    const xv = await api("/teams", { cookie: adminCookie, body: { name: "Masculino XV", ageClassCode: "Adults", gender: "m" } });
    expect(xv.status).toBe(201);
    expect(await one("SELECT max_squad FROM teams WHERE id = ?", xv.body.id)).toEqual({ max_squad: 23 });

    await saveClub(env.DB, { sport: "handball" });
    const other = await api("/teams", { cookie: adminCookie, body: { name: "Herren 1", ageClassCode: "Adults", gender: "m" } });
    expect(await one("SELECT max_squad FROM teams WHERE id = ?", other.body.id)).toEqual({ max_squad: 20 });
  });
});
