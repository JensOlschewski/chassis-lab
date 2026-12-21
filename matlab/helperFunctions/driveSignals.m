function drives = driveSignals(driveStruct)
% Builds the drives of the solution: the signal of each drive over time, by the
% name of the model JSON, split into three rows each. relonomic (motion drives)
% gives linear (x, y, z) and angular (rx, ry, rz) like the body velocities;
% force_torque gives force (x, y, z) and moment (x, y, z).
drives = struct();
drives.relonomic = signalsOf(driveStruct.signalReloStruct, 'linear', 'angular');
drives.force_torque = signalsOf(driveStruct.signalForceStruct, 'force', 'moment');
end

function group = signalsOf(signals, first, second)
group = struct();
for k = 1:numel(signals)
    rows = signals(k).signal_array;
    group.(signals(k).name) = struct(first, rows(1:3, :), second, rows(4:6, :));
end
end
