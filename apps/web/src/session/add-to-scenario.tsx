import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useLive } from '../lib/live.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Field, Modal, Problem, Select, useAction } from '../ui/controls.tsx';

const NEW = '';

export function AddToScenario({
  connection,
  seq,
  onClose,
}: {
  connection: string;
  seq: number;
  onClose: () => void;
}) {
  const t = useText();
  const navigate = useNavigate();
  const scenarios = useLive((state) => state.scenarios).filter((one) => one.problem === null);
  const [chosen, setChosen] = useState(scenarios[0]?.id ?? NEW);
  const [name, setName] = useState('');
  const add = useAction(async () => {
    let id = chosen;
    if (chosen === NEW) ({ id } = await api.createScenario({ name, connection, seq }));
    else await api.addStep(chosen, connection, seq);
    await navigate({ to: '/scenarios/$id', params: { id } });
  });
  return (
    <Modal title={t('Add to a scenario')} open onClose={onClose}>
      <form
        className="flex flex-col gap-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void add.start();
        }}
      >
        <p className="m-0 text-mute">
          {t('A message you sent is sent again. One you received becomes something to expect.')}
        </p>
        {scenarios.length > 0 && (
          <Select
            label={t('Scenario')}
            options={[...scenarios.map((one) => [one.id, one.name] as const), [NEW, t('A new one')] as const]}
            value={chosen}
            onChange={setChosen}
          />
        )}
        {chosen === NEW && (
          <Field
            label={t('Name')}
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
        <Problem text={add.error} />
        <Button type="submit" look="primary" className="self-start" disabled={add.busy}>
          {t('Add')}
        </Button>
      </form>
    </Modal>
  );
}
