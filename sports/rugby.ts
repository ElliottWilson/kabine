// Rugby union (XV and sevens), with broad age classes as in Brazil (Confederação Brasileira de Rugby: adults from 18,
// youth classes by age). Clubs adjust classes, squad size and duties under Administration.
// Guide: docs/dev/sports.md. Names are not machine-translated at runtime: write every language here.
import { ADULT_TEAM_SHORTS, defineSport, DUTY_KIOSK, DUTY_SHIRTS } from "../shared/sport-api";

export default defineSport({
  id: "rugby",
  name: { en: "Rugby", de: "Rugby", pt: "Rugby" },
  venue: "pitch",
  teamShorts: [...ADULT_TEAM_SHORTS, { word: "Masculino", short: "M" }, { word: "Feminino", short: "F" }],
  // Seasons follow the calendar year (national championships run within one year)
  seasonStart: { month: 1, day: 1 },
  // A match sheet has at most 23 players in XV (8 replacements); sevens teams lower it to 12
  maxSquad: 23,
  ageClasses: [
    { code: "U14", name: { en: "Under 14", de: "U14", pt: "Sub-14" }, rank: 0, youth: true, ageFrom: null, ageTo: 13, gameMinutes: 60 },
    { code: "U16", name: { en: "Under 16", de: "U16", pt: "Sub-16" }, rank: 1, youth: true, ageFrom: 14, ageTo: 15, gameMinutes: 80 },
    { code: "U18", name: { en: "Under 18", de: "U18", pt: "Sub-18" }, rank: 2, youth: true, ageFrom: 16, ageTo: 17, gameMinutes: 90 },
    // 2 × 40 minutes, half time and warm-up
    { code: "Adults", name: { en: "Adults", de: "Erwachsene", pt: "Adulto" }, rank: 3, youth: false, ageFrom: 18, ageTo: null, gameMinutes: 120 },
  ],
  dutyTypes: [
    // The home club provides touch judges when the federation names none
    { code: "touchjudge", name: { en: "Touch judge", de: "Linienrichter", pt: "Juiz de linha" }, mode: "onsite", whoParents: false, needsSkill: true },
    { code: "firstaid", name: { en: "First aid", de: "Erste Hilfe", pt: "Primeiros socorros" }, mode: "onsite", whoParents: true, needsSkill: true },
    DUTY_KIOSK,
    DUTY_SHIRTS,
  ],
  homeTemplate: [
    { duty: "touchjudge", slots: 2, before: 30, after: 0 },
    { duty: "firstaid", slots: 1, before: 30, after: 15 },
    { duty: "kiosk", slots: 2, before: 30, after: 60 },
  ],
  awayTemplate: [{ duty: "shirts", slots: 1, before: 0, after: 0 }],
});
