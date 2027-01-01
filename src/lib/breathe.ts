/** Lets the page draw and answer before long work goes on. Unlike a timer, this is not held back in a tab nobody looks at. */
export const breathe = (): Promise<void> =>
  new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });
