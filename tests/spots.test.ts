import { describe, expect, it } from 'vitest';
import { SPOTS } from '../src/data/spots';
import { checkSpot, facingAgrees, loadCoast } from '../scripts/spots-check';
import type { Spot } from '../src/engine/types';

// The coastline is OpenStreetMap's (src/data/coast-chania.json). See docs/spots-map-check-2026-12-06.md.
const coast = loadCoast();
const seaside = SPOTS.filter((s) => s.facing !== undefined);
const spot = (id: string) => SPOTS.find((s) => s.id === id)!;

describe('spots against the coastline', () => {
  it('puts every beach pin on its shore', () => {
    const off = seaside.map((s) => ({ id: s.id, m: checkSpot(coast, s).coastM })).filter((x) => x.m > 150);
    expect(off).toEqual([]);
  });

  it('has every beach looking at its open water', () => {
    const wrong = seaside.filter((s) => !facingAgrees(s.facing!, checkSpot(coast, s))).map((s) => s.id);
    expect(wrong).toEqual([]);
  });

  it('asks for the marine forecast at a point in the sea', () => {
    const bad = seaside.map((s) => ({ id: s.id, ...checkSpot(coast, s).seaPoint })).filter((p) => !p.atSea || p.coastKm < 0.5);
    expect(bad).toEqual([]);
  });

  it('catches the mistakes the first draft had', () => {
    // Almyrida's pin sat by Kalyves, 650 m from any shore; Tersanas' was 1.4 km inland
    expect(checkSpot(coast, { ...spot('almyrida'), lat: 35.447, lon: 24.172 } as Spot).coastM).toBeGreaterThan(500);
    expect(checkSpot(coast, { ...spot('tersanas'), lat: 35.564, lon: 24.101 } as Spot).coastM).toBeGreaterThan(1000);
    // Stavros' lagoon opens to the north, Loutro's bay to the east-south-east, Georgioupoli's beach to the north-east
    expect(facingAgrees(320, checkSpot(coast, spot('stavros')))).toBe(false);
    expect(facingAgrees(165, checkSpot(coast, spot('loutro')))).toBe(false);
    expect(facingAgrees(20, checkSpot(coast, spot('georgioupoli')))).toBe(false);
    // a marine point that falls on land is reported
    expect(checkSpot(coast, { ...spot('platanias'), facing: 180 } as Spot).seaPoint.atSea).toBe(false);
  });

  it('measures open water the way the map shows it', () => {
    const fal = checkSpot(coast, spot('falasarna'));
    expect(fal.fan16[12]).toBe(30); // west: open sea
    expect(fal.fan16[4]).toBe(0); // east: land
    expect(checkSpot(coast, spot('stavros')).openArc).toBeLessThan(45); // an almost closed lagoon
  });
});
