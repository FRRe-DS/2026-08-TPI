CREATE TABLE IF NOT EXISTS liquidaciones (
  id VARCHAR(36) NOT NULL,
  conductor_id VARCHAR(36) NOT NULL,
  desde DATETIME NOT NULL,
  hasta DATETIME NOT NULL,
  cantidad_viajes INTEGER NOT NULL,
  bruto NUMERIC(12, 2) NOT NULL,
  comision NUMERIC(12, 2) NOT NULL,
  neto NUMERIC(12, 2) NOT NULL,
  estado VARCHAR(20) NOT NULL,
  idempotency_key VARCHAR(255) NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT (now()),
  actualizado_en DATETIME NOT NULL DEFAULT (now()),
  PRIMARY KEY (id),
  UNIQUE (idempotency_key)
);

CREATE TABLE IF NOT EXISTS medios_pago (
  id VARCHAR(36) NOT NULL,
  cliente_id VARCHAR(36) NOT NULL,
  tipo VARCHAR(20) NOT NULL,
  alias VARCHAR(40) NOT NULL,
  ultimos4 VARCHAR(4),
  predeterminado BOOL NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT (now()),
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS parametros_tarifa (
  tipo_vehiculo ENUM('auto','moto') NOT NULL,
  base NUMERIC(12, 2) NOT NULL,
  por_km NUMERIC(12, 2) NOT NULL,
  por_min NUMERIC(12, 2) NOT NULL,
  minima NUMERIC(12, 2) NOT NULL,
  cargo_cancelacion NUMERIC(12, 2) NOT NULL,
  comision_pct NUMERIC(5, 2) NOT NULL,
  actualizado_en DATETIME NOT NULL DEFAULT (now()),
  PRIMARY KEY (tipo_vehiculo)
);

CREATE TABLE IF NOT EXISTS pagos (
  id VARCHAR(36) NOT NULL,
  viaje_id VARCHAR(255) NOT NULL,
  cliente_id VARCHAR(36) NOT NULL,
  conductor_id VARCHAR(36),
  medio_pago_id VARCHAR(36),
  tipo_vehiculo ENUM('auto','moto') NOT NULL,
  monto_estimado NUMERIC(12, 2) NOT NULL,
  monto_final NUMERIC(12, 2),
  comision_pct NUMERIC(5, 2),
  estado ENUM('autorizado','rechazado','capturado','cancelado_con_cargo','reintegrado_parcial','reintegrado') NOT NULL,
  capturado_en DATETIME,
  liquidacion_id VARCHAR(36),
  creado_en DATETIME NOT NULL DEFAULT (now()),
  actualizado_en DATETIME NOT NULL DEFAULT (now()),
  PRIMARY KEY (id),
  UNIQUE (viaje_id),
  CONSTRAINT fk_pagos_medio_pago FOREIGN KEY(medio_pago_id) REFERENCES medios_pago (id),
  CONSTRAINT fk_pagos_liquidacion FOREIGN KEY(liquidacion_id) REFERENCES liquidaciones (id)
);

CREATE TABLE IF NOT EXISTS operaciones_financieras (
  id VARCHAR(36) NOT NULL,
  pago_id VARCHAR(36) NOT NULL,
  tipo VARCHAR(30) NOT NULL,
  monto NUMERIC(12, 2) NOT NULL,
  resultado VARCHAR(10) NOT NULL,
  motivo VARCHAR(255),
  idempotency_key VARCHAR(255) NOT NULL,
  detalle JSON NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT (now()),
  PRIMARY KEY (id),
  CONSTRAINT fk_operaciones_pago FOREIGN KEY(pago_id) REFERENCES pagos (id),
  UNIQUE (idempotency_key)
);

INSERT IGNORE INTO parametros_tarifa (tipo_vehiculo, base, por_km, por_min, minima, cargo_cancelacion, comision_pct)
VALUES
  ('auto', 1500, 450, 120, 2000, 500, 15),
  ('moto', 1000, 300, 80, 1400, 350, 15);
