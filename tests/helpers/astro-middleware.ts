// Stand-in for the `astro:middleware` virtual module in unit tests.
export const defineMiddleware = <T>(handler: T) => handler;
