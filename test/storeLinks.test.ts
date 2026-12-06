import { describe, expect, it } from 'vitest';
import { cleanCardmarketLink, searchLink } from '../src/prices';

describe('Cardmarket links', () => {
  it('drops tracking parameters, keeps the product id', () => {
    expect(
      cleanCardmarketLink('https://www.cardmarket.com/en/Magic/Products?idProduct=812345&referrer=scryfall&utm_campaign=card_prices&utm_medium=text&utm_source=scryfall'),
    ).toBe('https://www.cardmarket.com/en/Magic/Products?idProduct=812345');
    expect(cleanCardmarketLink('https://www.cardmarket.com/en/Magic/Products/Singles/Dominaria/Llanowar-Elves?referrer=scryfall&utm_source=scryfall')).toBe(
      'https://www.cardmarket.com/en/Magic/Products/Singles/Dominaria/Llanowar-Elves',
    );
  });

  it('search text without quotes or other punctuation', () => {
    expect(cleanCardmarketLink("https://www.cardmarket.com/en/Magic/Products/Search?searchString=Teferi's+Reproach&utm_source=scryfall")).toBe(
      'https://www.cardmarket.com/en/Magic/Products/Search?searchString=Teferi+s+Reproach',
    );
    expect(searchLink('cardmarket', 'Lim-Dûl\'s Vault')).toBe('https://www.cardmarket.com/en/Magic/Products/Search?searchString=Lim-D%C3%BBl%20s%20Vault');
    expect(searchLink('cardmarket', 'Fire // Ice')).toBe('https://www.cardmarket.com/en/Magic/Products/Search?searchString=Fire%20Ice');
  });

  it('leaves other hosts alone', () => {
    expect(cleanCardmarketLink('https://www.tcgplayer.com/product/1?utm_source=scryfall')).toBe('https://www.tcgplayer.com/product/1?utm_source=scryfall');
  });
});
