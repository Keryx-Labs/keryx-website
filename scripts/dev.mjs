import { watch } from 'node:fs';
import { serve } from './server.mjs';
import { build } from './build.mjs';

build();
const { url } = await serve(Number(process.env.PORT ?? 4173));
console.log('Preview at ' + url + ' — save a source file and refresh your browser.');
let timer;
watch('src', { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      build();
    } catch (error) {
      console.error(error.message);
    }
  }, 150);
});
