import { expect, it } from 'vitest';
import { fromOutside } from '../src/lib/protocols.ts';

it('gives the address of a test server as it is seen from the outside', () => {
  const orders = 'ws://localhost:3000/test/orders?key=k&fault=slow,drop';
  expect(fromOutside(orders, 'https://tester.example.com')).toBe(
    'wss://tester.example.com/test/orders?key=k&fault=slow,drop',
  );
  expect(fromOutside(orders, 'http://localhost:8080')).toBe(
    'ws://localhost:8080/test/orders?key=k&fault=slow,drop',
  );
  expect(fromOutside('http://localhost:3000/test/events?key=k', 'https://tester.example.com')).toBe(
    'https://tester.example.com/test/events?key=k',
  );
  expect(fromOutside('http://localhost:3000/?key=k', 'http://10.0.0.5:3000')).toBe(
    'http://10.0.0.5:3000/?key=k',
  );
  // RabbitMQ is another program, with its own address.
  expect(fromOutside('amqp://rabbitmq:5672', 'https://tester.example.com')).toBe('amqp://rabbitmq:5672');
});
