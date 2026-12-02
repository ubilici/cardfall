import { describe, expect, it } from 'vitest';
import { collectionCsv } from '../src/csv';
import { identifierFor, matchCard, parseCondition, parseCsv, parseFinish, rowsFromCsv } from '../src/importer';
import type { InventoryItem } from '../src/inventory';
import type { ScryCard } from '../src/scryfall';

describe('parseCsv', () => {
  it('handles quotes, commas, newlines in quotes, CRLF and BOM', () => {
    expect(parseCsv('﻿a,b\r\n"x, ""y""","multi\nline"\r\n')).toEqual([
      ['a', 'b'],
      ['x, "y"', 'multi\nline'],
    ]);
  });
});

describe('rowsFromCsv', () => {
  it('reads Moxfield exports', () => {
    const csv = `"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"
"3","1","Llanowar Elves","dom","Near Mint","English","","","2026-01-01","168","False","False",""
"1","0","Ragavan, Nimble Pilferer","mh2","Lightly Played","English","foil","","2026-01-01","138","False","False",""`;
    const { rows } = rowsFromCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ qty: 3, forSale: 1, name: 'Llanowar Elves', set: 'dom', number: '168', finish: 'nonfoil', condition: 'NM' });
    expect(rows[1]).toMatchObject({ name: 'Ragavan, Nimble Pilferer', finish: 'foil', condition: 'LP' });
  });

  it('reads ManaBox exports with Scryfall ids', () => {
    const csv = `Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency
Sol Ring,CMM,Commander Masters,410,etched,uncommon,2,123,8C6E8AB8-0D2A-4A07-8C2B-1A2B3C4D5E6F,0.5,false,false,moderately_played,en,EUR`;
    const { rows } = rowsFromCsv(csv);
    expect(rows[0]).toMatchObject({ qty: 2, scryfallId: '8c6e8ab8-0d2a-4a07-8c2b-1a2b3c4d5e6f', finish: 'etched', condition: 'MP', set: 'cmm' });
    expect(identifierFor(rows[0])).toEqual({ id: '8c6e8ab8-0d2a-4a07-8c2b-1a2b3c4d5e6f' });
  });

  it('round-trips Cardfall exports in every format', () => {
    const item = {
      key: 'k', scryfallId: '8c6e8ab8-0d2a-4a07-8c2b-1a2b3c4d5e6f', name: 'Sol Ring', set: 'cmm', setName: 'Commander Masters', number: '410',
      rarity: 'uncommon', colors: [], typeLine: '', finish: 'foil', condition: 'HP', addedAt: '2026-01-01T00:00:00Z', updatedAt: 'x',
      prices: { cardmarket: null, tcgplayer: null, cardkingdom: null }, copies: [{ id: '1', status: 'keep', addedAt: 'x' }, { id: '2', status: 'sale', addedAt: 'x' }],
    } as InventoryItem;
    for (const f of ['moxfield', 'archidekt', 'manabox'] as const) {
      const { rows } = rowsFromCsv(collectionCsv([item], f));
      expect(rows[0], f).toMatchObject({ qty: 2, name: 'Sol Ring', set: 'cmm', number: '410', finish: 'foil', condition: 'HP' });
    }
  });

  it('skips empty/zero rows and rejects files without names', () => {
    expect(rowsFromCsv('Count,Name\n0,Foo\n2,Bar\n,').rows.map((r) => r.name)).toEqual(['Bar']);
    expect(() => rowsFromCsv('a,b\n1,2')).toThrow(/Name/);
  });
});

describe('normalisers and matching', () => {
  it('maps finishes and conditions from many spellings', () => {
    expect(['', 'normal', 'false', 'foil', 'Foil', 'true', 'etched', 'Etched Foil'].map(parseFinish)).toEqual(['nonfoil', 'nonfoil', 'nonfoil', 'foil', 'foil', 'foil', 'etched', 'etched']);
    expect(['Near Mint', 'near_mint', 'EX', 'Good', 'Played', 'Damaged', 'weird'].map(parseCondition)).toEqual(['NM', 'NM', 'LP', 'MP', 'HP', 'DMG', 'NM']);
  });
  it('matches returned cards to identifiers', () => {
    const cards = [{ id: 'a', name: 'Delver of Secrets // Insectile Aberration', set: 'isd', collector_number: '51' }] as ScryCard[];
    expect(matchCard({ set: 'ISD', collector_number: '51' }, cards)?.id).toBe('a');
    expect(matchCard({ name: 'Delver of Secrets' }, cards)?.id).toBe('a');
    expect(matchCard({ name: 'Delver of Secrets', set: 'm12' }, cards)).toBeUndefined();
  });
});
