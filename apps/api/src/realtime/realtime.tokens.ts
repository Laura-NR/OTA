/**
 * The process's `SocketFanout`. Kept out of the module file so a gateway can
 * import it without a circular import (the PAYMENT_PROVIDERS trap).
 */
export const SOCKET_FANOUT = 'ota:socket-fanout';
