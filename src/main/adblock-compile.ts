// Compiles the ad blocker's filter lists into a serialized engine. Runs in a utility process
// (adblock-compile.cjs) so the parse, which takes a second or two, never stalls the main process
// and with it the tabs' input, scrolling and animations.
import { FiltersEngine } from '@ghostery/adblocker';

process.parentPort.once('message', ({ data }) => {
  const { lists, resources } = data as { lists: string[]; resources: string };
  const engine = FiltersEngine.parse(lists.join('\n'));
  // Scriptlets and redirect targets (e.g. a no-op stand-in for a blocked analytics script).
  engine.updateResources(resources, String(resources.length));
  process.parentPort.postMessage(engine.serialize());
});
