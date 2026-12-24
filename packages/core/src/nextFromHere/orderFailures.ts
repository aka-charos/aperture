/**
 * Which failures of an ordering run count against the title they happened on.
 * Pure, pinned by modelOrder.test.ts.
 *
 * A title put down as failed is not asked again for a week, by the job or by a
 * batch, and the most watched titles go first: a provider that is down must
 * not put those aside. So a failure waits until the run shows whose fault it
 * was. Another title answered after it: this one's. The run stopped at a row of
 * failures: the provider's, and none is kept.
 */

/**
 * `answer`: the model answered and it could not be used. `provider`: it did
 * not answer, or refused. `lookup`: our own reading failed (a similarity query
 * on a busy database), which never says anything about the title.
 */
export type OrderFault = 'answer' | 'provider' | 'lookup'

export interface OrderFailure<T> {
  title: T
  message: string
  fault: OrderFault
}

/** This many titles failing in a row is not about them: the run stops. */
export const CONSECUTIVE_FAILURE_LIMIT = 5

export class FailureLedger<T> {
  private waiting: OrderFailure<T>[] = []
  private inARow = 0
  private stopped = false

  /** Notes a failure; true when it is the one that stops the run. */
  failed(failure: OrderFailure<T>): boolean {
    this.inARow += 1
    if (failure.fault !== 'lookup') this.waiting.push(failure)
    if (this.stopped || this.inARow < CONSECUTIVE_FAILURE_LIMIT) return false
    this.stopped = true
    return true
  }

  /** A title was ordered: the failures now known to be their titles' own. */
  ordered(): OrderFailure<T>[] {
    this.inARow = 0
    return this.take(() => true)
  }

  /**
   * What is left at the end of a run nothing stopped: an unusable answer is the
   * title's, a provider's silence with no answer after it is not.
   */
  finish(): OrderFailure<T>[] {
    return this.take(({ fault }) => fault === 'answer')
  }

  private take(keep: (failure: OrderFailure<T>) => boolean): OrderFailure<T>[] {
    const taken = this.stopped ? [] : this.waiting.filter(keep)
    this.waiting = []
    return taken
  }
}
