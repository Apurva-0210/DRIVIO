const { logger } = require('./logger');

const STATES = {
  CLOSED: 'CLOSED',
  OPEN: 'OPEN',
  HALF_OPEN: 'HALF_OPEN',
};

const registry = new Map();

class CircuitBreaker {
  constructor(name, options = {}) {
    this.name = name;
    this.failureThreshold = options.failureThreshold || 5;
    this.resetTimeoutMs = options.resetTimeoutMs || 30000;
    this.timeoutMs = options.timeoutMs || 5000;
    this.halfOpenMaxAttempts = options.halfOpenMaxAttempts || 2;

    this.state = STATES.CLOSED;
    this.failureCount = 0;
    this.successCount = 0;
    this.halfOpenAttempts = 0;
    this.openedAt = null;
    this.lastError = null;
    this.totalCalls = 0;
    this.totalFailures = 0;
    this.totalRejected = 0;

    registry.set(name, this);
  }

  _canExecute() {
    if (this.state === STATES.CLOSED) return true;
    if (this.state === STATES.OPEN) {
      if (Date.now() - this.openedAt >= this.resetTimeoutMs) {
        this.state = STATES.HALF_OPEN;
        this.halfOpenAttempts = 0;
        logger.info('circuit_breaker_half_open', { breaker: this.name });
        return true;
      }
      return false;
    }
    if (this.state === STATES.HALF_OPEN) {
      return this.halfOpenAttempts < this.halfOpenMaxAttempts;
    }
    return false;
  }

  _onSuccess() {
    this.successCount += 1;
    if (this.state === STATES.HALF_OPEN || this.failureCount > 0) {
      this.state = STATES.CLOSED;
      this.failureCount = 0;
      this.openedAt = null;
      this.halfOpenAttempts = 0;
      logger.info('circuit_breaker_closed', { breaker: this.name });
    }
  }

  _onFailure(err) {
    this.failureCount += 1;
    this.totalFailures += 1;
    this.lastError = err?.message || String(err);

    if (this.state === STATES.HALF_OPEN || this.failureCount >= this.failureThreshold) {
      if (this.state !== STATES.OPEN) {
        logger.warn('circuit_breaker_opened', {
          breaker: this.name,
          failures: this.failureCount,
          lastError: this.lastError,
        });
      }
      this.state = STATES.OPEN;
      this.openedAt = Date.now();
    }
  }

  async execute(fn, fallback = null) {
    this.totalCalls += 1;
    if (!this._canExecute()) {
      this.totalRejected += 1;
      if (typeof fallback === 'function') {
        return fallback(new Error(`Circuit breaker "${this.name}" is OPEN`));
      }
      const err = new Error(`Service temporarily unavailable (${this.name} circuit open)`);
      err.statusCode = 503;
      err.code = 'CIRCUIT_OPEN';
      throw err;
    }

    if (this.state === STATES.HALF_OPEN) {
      this.halfOpenAttempts += 1;
    }

    let timer;
    try {
      const result = await Promise.race([
        Promise.resolve().then(fn),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const timeoutErr = new Error(`${this.name} timed out after ${this.timeoutMs}ms`);
            timeoutErr.code = 'ETIMEDOUT';
            reject(timeoutErr);
          }, this.timeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
      clearTimeout(timer);
      this._onSuccess();
      return result;
    } catch (err) {
      clearTimeout(timer);
      this._onFailure(err);
      if (typeof fallback === 'function') {
        return fallback(err);
      }
      throw err;
    }
  }

  getStatus() {
    return {
      name: this.name,
      state: this.state,
      failureCount: this.failureCount,
      successCount: this.successCount,
      totalCalls: this.totalCalls,
      totalFailures: this.totalFailures,
      totalRejected: this.totalRejected,
      lastError: this.lastError,
      openedAt: this.openedAt ? new Date(this.openedAt).toISOString() : null,
    };
  }
}

function getAllBreakerStatuses() {
  return Array.from(registry.values()).map((b) => b.getStatus());
}

module.exports = { CircuitBreaker, STATES, getAllBreakerStatuses };
