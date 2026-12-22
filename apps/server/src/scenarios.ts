import { parseScenario, type Scenario } from '@socket-tester/runner';
import type { ScenarioInfo } from '@socket-tester/schema';
import { TextFiles } from './text-files.ts';

export class Scenarios extends TextFiles {
  constructor(directory: string | null) {
    super(directory, 'scenario');
  }

  list(): ScenarioInfo[] {
    return this.files().map((id) => {
      try {
        const { name, steps } = this.read(id);
        return { id, name, steps: steps.length, problem: null };
      } catch (error) {
        return { id, name: this.nameOf(id), steps: 0, problem: (error as Error).message };
      }
    });
  }

  read(id: string): Scenario {
    return parseScenario(this.text(id), this.nameOf(id));
  }
}
