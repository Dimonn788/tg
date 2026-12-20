import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseHstatsResponse,
  parseMsptResponse,
  parseTpsResponse,
  stripMinecraftColors,
} from "../src/status.js";

describe("Парсеры статуса сервера", () => {
  it("убирает цветовые коды Minecraft", () => {
    assert.equal(stripMinecraftColors("§aTPS §f20.0"), "TPS 20.0");
  });

  it("парсит TPS из ответа Paper", () => {
    assert.deepEqual(parseTpsResponse("TPS from last 1m, 5m, 15m: 20.0, 19.8, 19.9"), {
      tps1: 20,
      tps5: 19.8,
      tps15: 19.9,
    });
    assert.deepEqual(parseTpsResponse("§aTPS from last 1m, 5m, 15m: §f*20.0, *20.0, 18.5"), {
      tps1: 20,
      tps5: 20,
      tps15: 18.5,
    });
    assert.equal(parseTpsResponse("Unknown or incomplete command"), null);
    assert.equal(parseTpsResponse(""), null);
  });

  it("парсит MSPT из ответа Paper (среднее за первые 5 секунд)", () => {
    assert.equal(
      parseMsptResponse("Server tick times (avg/min/max) from last 5s, 10s, 1m:\n◴ 2.7/1.6/7.8, 2.6/1.6/7.8, 2.6/1.4/8.7"),
      2.7,
    );
    assert.equal(parseMsptResponse("§a1,25/0,9/3,0"), 1.25);
    assert.equal(parseMsptResponse("no numbers"), null);
  });

  it("парсит JSON плагина Horiz4nStatus и считает проценты", () => {
    const parsed = parseHstatsResponse(
      '{"tps1":20.0,"tps5":19.95,"tps15":19.8,"mspt":2.55,"cpu":12.34,"ramUsed":512,"ramTotal":2048,"diskUsed":15360,"diskTotal":51200}',
    );
    assert.deepEqual(parsed, {
      tps: { tps1: 20, tps5: 19.95, tps15: 19.8 },
      mspt: 2.55,
      cpuPercent: 12.3,
      ram: { usedMb: 512, totalMb: 2048, percent: 25 },
      disk: { usedMb: 15360, totalMb: 51200, percent: 30 },
    });
  });

  it("терпит цветовые коды вокруг JSON и отклоняет битый JSON", () => {
    const parsed = parseHstatsResponse(
      '§a{"tps1":20,"tps5":20,"tps15":20,"mspt":3,"cpu":5,"ramUsed":100,"ramTotal":0,"diskUsed":10,"diskTotal":100}',
    );
    assert.equal(parsed?.ram.percent, 0);
    assert.equal(parsed?.disk.percent, 10);
    assert.equal(parseHstatsResponse("Unknown or incomplete command"), null);
    assert.equal(parseHstatsResponse('{"tps1":20}'), null);
    assert.equal(parseHstatsResponse("{broken"), null);
  });
});
