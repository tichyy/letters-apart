import type { Postcard } from './protocol';

/**
 * Which page of received postcards to ask the server for, and which card to show
 * when a page arrives. The server answers each request with a page; deleting the
 * only card on the last page answers with the page before it.
 */
export class GalleryPaging {
  /** The page shown. */
  page = 0;
  /** Where to land once the next page arrives: a card index on a page. */
  private landing = { page: 0, index: 0 };

  /** Start again from the first card. */
  open(): void {
    this.landing = { page: 0, index: 0 };
  }

  /** A page arrived: the index of the card to show first, or -1 if it has none. An
   * earlier page than asked for (the last one emptied) shows its last card. */
  arrived(cards: Postcard[], page: number): number {
    const { landing } = this;
    this.page = page;
    this.landing = { page, index: 0 };
    if (!cards.length) return -1;
    return page < landing.page ? cards.length - 1 : Math.min(landing.index, cards.length - 1);
  }

  /** Turning back past the first card: the page to ask for, landing on its last card. */
  previous(): number {
    this.landing = { page: this.page - 1, index: Infinity };
    return this.page - 1;
  }

  /** Turning on past the last card: the page to ask for, from its first card. */
  next(): number {
    this.landing = { page: this.page + 1, index: 0 };
    return this.page + 1;
  }

  /** The card at `index` is being deleted: land where it was once the page returns. */
  removing(index: number): void {
    this.landing = { page: this.page, index };
  }
}
