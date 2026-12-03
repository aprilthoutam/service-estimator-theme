import { handleRequest } from './handler.mjs';

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  }
};
