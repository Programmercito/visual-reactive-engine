type Wins = [number, number];

export class WinTally {
  private date = '';
  private wins: Wins = [0, 0];
  private readonly key: string;
  private readonly storage: Storage | null;
  private readonly now: () => Date;

  constructor(names: [string, string], storage: Storage | null, now = () => new Date()) {
    this.key = `competition-wins:${JSON.stringify(names)}`;
    this.storage = storage;
    this.now = now;
  }

  current(): Wins {
    const now = this.now();
    const date = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    if (date !== this.date) {
      this.date = date;
      this.wins = [0, 0];
      try {
        const saved = this.storage?.getItem(this.key);
        if (saved) {
          const data: unknown = JSON.parse(saved);
          if (typeof data !== 'object' || data === null || !('date' in data) || !('wins' in data)
            || typeof data.date !== 'string' || !Array.isArray(data.wins) || data.wins.length !== 2
            || !data.wins.every((count: unknown) => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0)) {
            throw new Error('Formato de victorias inválido');
          }
          if (data.date === date) this.wins = [data.wins[0], data.wins[1]];
        }
      } catch (error: unknown) {
        console.error('No se pudieron leer las victorias:', error);
      }
    }
    return [...this.wins];
  }

  record(winner: 0 | 1): Wins {
    this.current();
    this.wins[winner]++;
    try {
      this.storage?.setItem(this.key, JSON.stringify({ date: this.date, wins: this.wins }));
    } catch (error: unknown) {
      console.error('No se pudieron guardar las victorias:', error);
    }
    return [...this.wins];
  }
}
