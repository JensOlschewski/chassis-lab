% Run from matlab/: matlab -batch "addpath(genpath('.')); driveSignalsTest"
s = struct('name', 'Lift', 'signal_array', [1 2 3; 0 0 0; 4 5 6; 0 0 0; 0 0 0; 7 8 9], 'signal_grad', []);
f = struct('name', 'Push', 'signal_array', [1 2; 0 0; 0 0; 0 0; 0 0; 3 4], 'signal_grad', []);
d = driveSignals(struct('signalReloStruct', s, 'signalForceStruct', s([])));
assert(isequal(d.relonomic.Lift.linear, [1 2 3; 0 0 0; 4 5 6]));
assert(isequal(d.relonomic.Lift.angular(3, :), [7 8 9]));
assert(isempty(fieldnames(d.force_torque)));
d = driveSignals(struct('signalReloStruct', s([]), 'signalForceStruct', f));
assert(isequal(d.force_torque.Push.force, [1 2; 0 0; 0 0]));
assert(isequal(d.force_torque.Push.moment(3, :), [3 4]));
assert(isequal(fieldnames(d.force_torque.Push), {'force'; 'moment'}));
disp('driveSignalsTest ok');
