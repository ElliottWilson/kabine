// Handball, as played in German associations (age classes A–E, youth referees).
import { ADULT_TEAM_SHORTS, ADULTS_HOME_TEMPLATE, CHILD_VIA_PARENTS, defineSport, DUTY_KIOSK, DUTY_SHIRTS } from "../shared/sport-api";

export default defineSport({
  id: "handball",
  name: { en: "Handball", de: "Handball", pt: "Handebol" },
  teamShorts: ADULT_TEAM_SHORTS,
  venue: "hall",
  seasonStart: { month: 7, day: 1 },
  ageClasses: [
    { code: "Bambini", name: { en: "Bambini", de: "Bambini", pt: "Bambini" }, rank: 0, youth: true, ageFrom: null, ageTo: 5, gameMinutes: 60, child: CHILD_VIA_PARENTS },
    { code: "Minis", name: { en: "Minis", de: "Minis", pt: "Minis" }, rank: 1, youth: true, ageFrom: 6, ageTo: 8, gameMinutes: 60, child: CHILD_VIA_PARENTS },
    { code: "E", name: { en: "E youth", de: "E-Jugend", pt: "Sub-11 (E)" }, rank: 2, youth: true, ageFrom: 9, ageTo: 10, gameMinutes: 75, child: CHILD_VIA_PARENTS },
    { code: "D", name: { en: "D youth", de: "D-Jugend", pt: "Sub-13 (D)" }, rank: 3, youth: true, ageFrom: 11, ageTo: 12, gameMinutes: 90 },
    { code: "C", name: { en: "C youth", de: "C-Jugend", pt: "Sub-15 (C)" }, rank: 4, youth: true, ageFrom: 13, ageTo: 14, gameMinutes: 90 },
    { code: "B", name: { en: "B youth", de: "B-Jugend", pt: "Sub-17 (B)" }, rank: 5, youth: true, ageFrom: 15, ageTo: 16, gameMinutes: 90 },
    { code: "A", name: { en: "A youth", de: "A-Jugend", pt: "Sub-19 (A)" }, rank: 6, youth: true, ageFrom: 17, ageTo: 18, gameMinutes: 120 },
    { code: "Adults", name: { en: "Adults", de: "Aktive", pt: "Adultos" }, rank: 7, youth: false, ageFrom: 19, ageTo: null, gameMinutes: 120 },
  ],
  dutyTypes: [
    DUTY_KIOSK,
    { code: "timekeeper", name: { en: "Timekeeper", de: "Zeitnehmer", pt: "Cronometrista" }, mode: "onsite", whoParents: true, needsSkill: true },
    { code: "scorer", name: { en: "Scorer", de: "Sekretär", pt: "Mesário" }, mode: "onsite", whoParents: true, needsSkill: true },
    DUTY_SHIRTS,
    // A duty of the team like the others: clubs put it into the home game template of the age groups that need it
    { code: "referee", name: { en: "Youth referee", de: "Jugendschiedsrichter", pt: "Árbitro jovem" }, mode: "onsite", whoParents: true, needsSkill: true, skillGrant: "admin" },
  ],
  homeTemplate: [
    { duty: "kiosk", slots: 2, before: 20, after: 20 },
    { duty: "timekeeper", slots: 1, before: 15, after: 0 },
    { duty: "shirts", slots: 1, before: 0, after: 0 },
  ],
  extraHomeTemplates: [ADULTS_HOME_TEMPLATE],
  awayTemplate: [
    { duty: "scorer", slots: 1, before: 15, after: 0 },
    { duty: "shirts", slots: 1, before: 0, after: 0 },
  ],
});
