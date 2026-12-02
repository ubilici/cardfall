import { buildScenes } from './scene';

export default async function globalSetup() {
  await buildScenes();
}
