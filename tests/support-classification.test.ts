import { classifyDelay } from '../src/modules/support/delay-classification';

describe('classifyDelay', () => {
  const fifteenMinutes = 15 * 60 * 1000;

  it('should detect payment delay', () => {
    expect(
      classifyDelay('PLACED', 'PENDING', false, fifteenMinutes)
    ).toBe('PAYMENT_DELAY');
  });

  it('should return UNKNOWN before 15 minutes', () => {
    expect(
      classifyDelay('ACCEPTED', 'SUCCEEDED', false, 5 * 60 * 1000)
    ).toBe('UNKNOWN');
  });

  it('should detect restaurant preparation delay', () => {
    expect(
      classifyDelay('ACCEPTED', 'SUCCEEDED', false, fifteenMinutes)
    ).toBe('RESTAURANT_PREPARATION_DELAY');
  });

  it('should detect rider assignment delay', () => {
    expect(
      classifyDelay('READY', 'SUCCEEDED', false, fifteenMinutes)
    ).toBe('RIDER_ASSIGNMENT_DELAY');
  });

  it('should detect rider travel delay', () => {
    expect(
      classifyDelay('PICKED_UP', 'SUCCEEDED', true, fifteenMinutes)
    ).toBe('RIDER_TRAVEL_DELAY');
  });

  it('should return UNKNOWN for other statuses', () => {
    expect(
      classifyDelay('DELIVERED', 'SUCCEEDED', true, fifteenMinutes)
    ).toBe('UNKNOWN');
  });
});
