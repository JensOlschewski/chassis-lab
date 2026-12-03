function drives = driveSignals(driveStruct)
% Builds the drives of the solution: the signal of each drive over time, by the
% name of the model JSON, split into linear (x, y, z) and angular (rx, ry, rz)
% like the body velocities. relonomic are the motion drives, force_torque the
% force drives.
drives = struct();
drives.relonomic = signalsOf(driveStruct.signalReloStruct);
drives.force_torque = signalsOf(driveStruct.signalForceStruct);
end

function group = signalsOf(signals)
group = struct();
for k = 1:numel(signals)
    rows = signals(k).signal_array;
    group.(signals(k).name) = struct('linear', rows(1:3, :), 'angular', rows(4:6, :));
end
end
