const DATA = {
 "csv": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/normalize",
  "sourceType": "inline",
  "request": {
   "format": "csv",
   "template": "financial_table",
   "observedAt": "2026-12-29T18:09:29Z",
   "limit": 100,
   "maxAgeSeconds": 86400,
   "contentHash": "0xd0bf81a953dc513e2e30c78f2fcb0de12e210f4c36005c9376eed18ce5abf360"
  },
  "sources": [
   {
    "name": "inline",
    "type": "inline",
    "role": "data",
    "locator": null,
    "fetchedAt": "2026-12-29T18:09:29.896Z",
    "observedAt": "2026-12-29T18:09:29.000Z",
    "maxAgeSeconds": 86400,
    "latencyMs": 0,
    "blockNumber": null,
    "contentHash": "0xd0bf81a953dc513e2e30c78f2fcb0de12e210f4c36005c9376eed18ce5abf360"
   }
  ],
  "observedAt": "2026-12-29T18:09:29.000Z",
  "maxAgeSeconds": 86400,
  "isStale": false,
  "data": {
   "format": "csv",
   "template": "financial_table",
   "recordPath": null,
   "recordCount": 1,
   "returnedCount": 1,
   "records": [
    {
     "ticker": "EXMPL",
     "fiscal_period": "Q4 2025",
     "revenue": "1250000.00"
    }
   ],
   "fields": [
    {
     "name": "ticker",
     "originalName": "Ticker",
     "type": "string",
     "unit": null,
     "decimals": null,
     "baseUnits": null,
     "nullCount": 0
    },
    {
     "name": "fiscal_period",
     "originalName": "Fiscal Period",
     "type": "string",
     "unit": null,
     "decimals": null,
     "baseUnits": null,
     "nullCount": 0
    },
    {
     "name": "revenue",
     "originalName": "Revenue",
     "type": "decimal",
     "unit": "USD",
     "decimals": 2,
     "baseUnits": [
      "125000000"
     ],
     "nullCount": 0
    }
   ]
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "document_parsed",
    "columns_have_one_type"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "payloadHash": "0x490d53cdcae730f1dfa27db9abc15da36875fe61e62c4004906a6f99b802b4b5",
   "nonce": "0xfbb0f91391aad1c1d07df786ef37b2895cde6127555d0371e22fc4c1f46d00ad",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:09:29Z",
   "expiresAt": "2026-12-29T18:14:29Z",
   "signature": "0xa31f219e2f348146e69d69e16fc721679cae4ba97983bc88deb81b317cf34bf94a3da8b74996737f10fe3b75e737a308d78aab4a34d27ec7ded5c57f0ac2b60d1b"
  }
 },
 "xml": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/normalize",
  "sourceType": "inline",
  "request": {
   "format": "xml",
   "template": "financial_table",
   "observedAt": "2026-12-29T18:09:29Z",
   "limit": 100,
   "maxAgeSeconds": 86400,
   "contentHash": "0x268ff1ea82900545ed5481804ba087348945ea681a97a3e670735d317d642528"
  },
  "sources": [
   {
    "name": "inline",
    "type": "inline",
    "role": "data",
    "locator": null,
    "fetchedAt": "2026-12-29T18:09:29.914Z",
    "observedAt": "2026-12-29T18:09:29.000Z",
    "maxAgeSeconds": 86400,
    "latencyMs": 0,
    "blockNumber": null,
    "contentHash": "0x268ff1ea82900545ed5481804ba087348945ea681a97a3e670735d317d642528"
   }
  ],
  "observedAt": "2026-12-29T18:09:29.000Z",
  "maxAgeSeconds": 86400,
  "isStale": false,
  "data": {
   "format": "xml",
   "template": "financial_table",
   "recordPath": "filings.filing",
   "recordCount": 2,
   "returnedCount": 2,
   "records": [
    {
     "ticker": "EXMPL",
     "net_income": "310000.00"
    },
    {
     "ticker": "SMPLE",
     "net_income": "84500.00"
    }
   ],
   "fields": [
    {
     "name": "ticker",
     "originalName": "Ticker",
     "type": "string",
     "unit": null,
     "decimals": null,
     "baseUnits": null,
     "nullCount": 0
    },
    {
     "name": "net_income",
     "originalName": "NetIncome",
     "type": "decimal",
     "unit": "USD",
     "decimals": 2,
     "baseUnits": [
      "31000000",
      "8450000"
     ],
     "nullCount": 0
    }
   ]
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "document_parsed",
    "columns_have_one_type"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "payloadHash": "0x75492f7b587cccd61bd0a40ee4cc76931eedb682bc2c152efe91d8678fb4b52b",
   "nonce": "0xe1b7c331dd491f9a5137cd22ddd9231f584fc22dadcaf2a524b821ee329129e7",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:09:29Z",
   "expiresAt": "2026-12-29T18:14:29Z",
   "signature": "0x5c6d2ec8a59ecf10f4764d79fbfb329eb78dfdcf139a2836820ef69b242145f4092a19e435ad7a583f1c89aec4ea1ecbf152b598af3ff50c75e5396d48aa1ff01b"
  }
 },
 "api": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/normalize",
  "sourceType": "inline",
  "request": {
   "format": "json",
   "template": "financial_table",
   "observedAt": "2026-12-29T18:09:29Z",
   "limit": 100,
   "maxAgeSeconds": 86400,
   "contentHash": "0xe5b19ba5170e5a7db51ffb3e70835c9e4ca1987462b143b01fc0cac233f9c81c"
  },
  "sources": [
   {
    "name": "inline",
    "type": "inline",
    "role": "data",
    "locator": null,
    "fetchedAt": "2026-12-29T18:09:29.925Z",
    "observedAt": "2026-12-29T18:09:29.000Z",
    "maxAgeSeconds": 86400,
    "latencyMs": 0,
    "blockNumber": null,
    "contentHash": "0xe5b19ba5170e5a7db51ffb3e70835c9e4ca1987462b143b01fc0cac233f9c81c"
   }
  ],
  "observedAt": "2026-12-29T18:09:29.000Z",
  "maxAgeSeconds": 86400,
  "isStale": false,
  "data": {
   "format": "json",
   "template": "financial_table",
   "recordPath": null,
   "recordCount": 1,
   "returnedCount": 1,
   "records": [
    {
     "ticker": "EXMPL",
     "closing_price": "1234.50"
    }
   ],
   "fields": [
    {
     "name": "ticker",
     "originalName": "Ticker",
     "type": "string",
     "unit": null,
     "decimals": null,
     "baseUnits": null,
     "nullCount": 0
    },
    {
     "name": "closing_price",
     "originalName": "Closing Price",
     "type": "decimal",
     "unit": "USD",
     "decimals": 2,
     "baseUnits": [
      "123450"
     ],
     "nullCount": 0
    }
   ]
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "document_parsed",
    "columns_have_one_type"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "payloadHash": "0xc1324bfdc484e47a12d106817f76b3c4da7e9801bb643c83dd75eb3799d9f7db",
   "nonce": "0x5fa6d0ec722f7cf182cba1c0256e5946d74102f9b3bf2be8ce058c88a21b170f",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:09:29Z",
   "expiresAt": "2026-12-29T18:14:29Z",
   "signature": "0x24b5a1c7c80dd19cef6a9175843a8e167b78ffa60ad491d41a389346f5c83f8f1f9b8899092665ce8de43b53a12a279c8346ad9c65f5a8283fa73e7565a4a58e1b"
  }
 },
 "quote": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/quote",
  "sourceType": "onchain",
  "request": {
   "symbol": "AAPL",
   "source": "auto"
  },
  "sources": [
   {
    "name": "Chainlink Data Feed",
    "type": "onchain",
    "role": "data",
    "locator": "https://robinhoodchain.blockscout.com/address/0x6B22A786bAa607d76728168703a39Ea9C99f2cD0",
    "fetchedAt": "2026-12-29T18:09:30.099Z",
    "observedAt": "2026-12-29T17:23:30.000Z",
    "maxAgeSeconds": 86400,
    "latencyMs": 165,
    "blockNumber": "149243278",
    "contentHash": null
   }
  ],
  "observedAt": "2026-12-29T17:23:30.000Z",
  "maxAgeSeconds": 86400,
  "isStale": false,
  "data": {
   "symbol": "AAPL",
   "currency": "USD",
   "price": {
    "decimal": "342.92609356",
    "units": "34292609356",
    "decimals": 8
   },
   "basis": "per_token",
   "provider": "chainlink",
   "feed": "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0",
   "feedDescription": "Robinhood AAPL / USD",
   "roundId": "18446744073709552812",
   "token": "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
   "uiMultiplier": {
    "decimal": "1.00109061696538866",
    "units": "1001090616965388660",
    "decimals": 18
   }
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "chain_id",
    "feed_matches_symbol",
    "token_matches_symbol",
    "price_positive",
    "oracle_not_paused"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "payloadHash": "0xe3077c2188de46ffcd62ec5987ed99e6ed4561038857bd0f85e0e7f35274573d",
   "nonce": "0x8c5c3bdcdb39695a731abe7c1f7b8b45363aa9cb8f5c91019d429a52c5a9e28d",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:09:30Z",
   "expiresAt": "2026-12-29T18:14:30Z",
   "signature": "0x0656a925e9f2846da60a7859342b8c365c1e08349f99dc302e30a60d5168f6927c579e51ed538a8858a0c1d7f57f066c61522e7c6fef9cde5a72bf1d05c8d26b1b"
  }
 },
 "dex": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/dex/liquidity",
  "sourceType": "onchain",
  "request": {
   "token": "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
   "venue": "all",
   "pair": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"
  },
  "sources": [
   {
    "name": "Robinhood Chain",
    "type": "onchain",
    "role": "data",
    "locator": "https://robinhoodchain.blockscout.com/token/0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
    "fetchedAt": "2026-12-29T18:09:30.474Z",
    "observedAt": "2026-12-29T18:09:29.000Z",
    "maxAgeSeconds": 120,
    "latencyMs": 365,
    "blockNumber": "149243278",
    "contentHash": null
   }
  ],
  "observedAt": "2026-12-29T18:09:29.000Z",
  "maxAgeSeconds": 120,
  "isStale": false,
  "data": {
   "token": {
    "address": "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
    "symbol": "AAPL",
    "name": "Apple \u2022 Robinhood Token",
    "decimals": 18
   },
   "pair": {
    "address": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    "symbol": "USDG",
    "name": "Global Dollar",
    "decimals": 6
   },
   "venues": [
    {
     "venue": "uniswap-v2",
     "status": "ok",
     "poolCount": 1
    },
    {
     "venue": "uniswap-v3",
     "status": "ok",
     "poolCount": 4
    },
    {
     "venue": "uniswap-v4",
     "status": "ok",
     "poolCount": 3
    },
    {
     "venue": "aero",
     "status": "ok",
     "poolCount": 1
    },
    {
     "venue": "ramses",
     "status": "ok",
     "poolCount": 4
    }
   ],
   "pools": [
    {
     "venue": "uniswap-v2",
     "pool": "0xd0bBF7DF4e357eb3D6276df5A5903bD42bBF3647",
     "feePips": 3000,
     "type": "constant_product",
     "activeLiquidity": null,
     "tick": null,
     "price": {
      "decimal": "344.64016460979266926",
      "units": "344640164609792669260",
      "decimals": 18
     },
     "reserves": {
      "token": {
       "decimal": "0.000026453678172776",
       "units": "26453678172776",
       "decimals": 18
      },
      "pair": {
       "decimal": "0.009117",
       "units": "9117",
       "decimals": 6
      }
     }
    },
    {
     "venue": "uniswap-v3",
     "pool": "0x60F3Fe775753Aa7BaAe832f8C113212feeaeBfb2",
     "feePips": 100,
     "type": "concentrated",
     "tick": -158627,
     "reserves": {
      "token": {
       "decimal": "0.000000000000000001",
       "units": "1",
       "decimals": 18
      },
      "pair": {
       "decimal": "0.000002",
       "units": "2",
       "decimals": 6
      }
     },
     "activeLiquidity": "0",
     "price": null
    },
    {
     "venue": "uniswap-v3",
     "pool": "0xAae0d815EE56e4092a5E5C2911E676Fea50B2d6D",
     "feePips": 500,
     "type": "concentrated",
     "tick": 217934,
     "reserves": {
      "token": {
       "decimal": "111.593967216791233353",
       "units": "111593967216791233353",
       "decimals": 18
      },
      "pair": {
       "decimal": "44676.308654",
       "units": "44676308654",
       "decimals": 6
      }
     },
     "activeLiquidity": "119672676377733028",
     "price": {
      "decimal": "343.305580284570486323",
      "units": "343305580284570486323",
      "decimals": 18
     }
    },
    {
     "venue": "uniswap-v3",
     "pool": "0x783C9bbB765047CFdD2b84b92b2Ca9F11D34b7Ed",
     "feePips": 3000,
     "type": "concentrated",
     "tick": 217944,
     "reserves": {
      "token": {
       "decimal": "45.188596949013827887",
       "units": "45188596949013827887",
       "decimals": 18
      },
      "pair": {
       "decimal": "23186.026382",
       "units": "23186026382",
       "decimals": 6
      }
     },
     "activeLiquidity": "32028388630508384",
     "price": {
      "decimal": "342.970699179000626007",
      "units": "342970699179000626007",
      "decimals": 18
     }
    },
    {
     "venue": "uniswap-v3",
     "pool": "0x3714aa8105DE1f384481B425788Af413748C1837",
     "feePips": 10000,
     "type": "concentrated",
     "tick": 217888,
     "reserves": {
      "token": {
       "decimal": "0.51232860789087603",
       "units": "512328607890876030",
       "decimals": 18
      },
      "pair": {
       "decimal": "669.262991",
       "units": "669262991",
       "decimals": 6
      }
     },
     "activeLiquidity": "178756315178865",
     "price": {
      "decimal": "344.891717707918289887",
      "units": "344891717707918289887",
      "decimals": 18
     }
    },
    {
     "venue": "uniswap-v4",
     "pool": "0xfc92d9360d3cf2333b1ff0b43122fb230deb83377a7df63d82d0dee8153e1e6c",
     "type": "concentrated",
     "feePips": 500,
     "tick": 218378,
     "reserves": null,
     "price": null,
     "activeLiquidity": "0"
    },
    {
     "venue": "uniswap-v4",
     "pool": "0xc748f4671a867db48b552f6b7650bf3255e05f80f00e3f7aad1b17ccb7898fdb",
     "type": "concentrated",
     "feePips": 3000,
     "tick": 217935,
     "reserves": null,
     "price": {
      "decimal": "343.268875890806873467",
      "units": "343268875890806873467",
      "decimals": 18
     },
     "activeLiquidity": "268967469825336727"
    },
    {
     "venue": "uniswap-v4",
     "pool": "0xda4116b5894ee7479e64eae9276e1a2944ef0e5ce863a299d296a15618deee01",
     "type": "concentrated",
     "feePips": 10000,
     "tick": 217888,
     "reserves": null,
     "price": {
      "decimal": "344.906468028983650681",
      "units": "344906468028983650681",
      "decimals": 18
     },
     "activeLiquidity": "143562663327919"
    },
    {
     "venue": "aero",
     "pool": "0x907a9EA0D9b7c9b3B42A923375BEB9d2C09D794A",
     "feePips": 138,
     "type": "concentrated",
     "tick": 217929,
     "reserves": {
      "token": {
       "decimal": "0.01454512419214824",
       "units": "14545124192148240",
       "decimals": 18
      },
      "pair": {
       "decimal": "4.996141",
       "units": "4996141",
       "decimals": 6
      }
     },
     "activeLiquidity": "269570277735",
     "price": {
      "decimal": "343.4866766002928489",
      "units": "343486676600292848900",
      "decimals": 18
     }
    },
    {
     "venue": "ramses",
     "pool": "0x6f7368F0dd18a4E1db631095363d109E6aDe9293",
     "feePips": 900,
     "type": "concentrated",
     "tick": 217943,
     "reserves": {
      "token": {
       "decimal": "0.66243258204652117",
       "units": "662432582046521170",
       "decimals": 18
      },
      "pair": {
       "decimal": "238.286434",
       "units": "238286434",
       "decimals": 6
      }
     },
     "activeLiquidity": "324482919105581",
     "price": {
      "decimal": "343.01599592391503464",
      "units": "343015995923915034640",
      "decimals": 18
     }
    },
    {
     "venue": "ramses",
     "pool": "0x8f7B279F32885AB2C53BaCbc935958122bC3c204",
     "feePips": 1500,
     "type": "concentrated",
     "tick": 218894,
     "reserves": {
      "token": {
       "decimal": "0.000507189977582424",
       "units": "507189977582424",
       "decimals": 18
      },
      "pair": {
       "decimal": "0.000537",
       "units": "537",
       "decimals": 6
      }
     },
     "activeLiquidity": "0",
     "price": null
    },
    {
     "venue": "ramses",
     "pool": "0xBB29B3975729a8dcfFe750561fBfe7846eBfeceE",
     "type": "liquidity_book",
     "feePips": 2500,
     "activeLiquidity": null,
     "tick": null,
     "price": null,
     "reserves": {
      "token": {
       "decimal": "0",
       "units": "0",
       "decimals": 18
      },
      "pair": {
       "decimal": "0",
       "units": "0",
       "decimals": 6
      }
     }
    },
    {
     "venue": "ramses",
     "pool": "0x6043399B671E90E187A96af64c5DE4dbb86791b2",
     "type": "liquidity_book",
     "feePips": 200,
     "activeLiquidity": null,
     "tick": null,
     "price": null,
     "reserves": {
      "token": {
       "decimal": "0",
       "units": "0",
       "decimals": 18
      },
      "pair": {
       "decimal": "0",
       "units": "0",
       "decimals": 6
      }
     }
    }
   ],
   "reference": {
    "venue": "uniswap-v3",
    "pool": "0xAae0d815EE56e4092a5E5C2911E676Fea50B2d6D",
    "price": {
     "decimal": "343.305580284570486323",
     "units": "343305580284570486323",
     "decimals": 18
    },
    "basis": "deepest_pair_balance"
   },
   "oracle": {
    "feed": "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0",
    "price": {
     "decimal": "342.92609356",
     "units": "34292609356",
     "decimals": 8
    },
    "observedAt": "2026-12-29T17:23:30.000Z",
    "deviationBps": 11
   },
   "coverage": "Uniswap v2 pairs, v3 pools at 4 standard fee tiers, and v4 pools at 4 standard keys without hooks. Aero Slipstream and volatile pools. Ramses v3, volatile classic and DLMM pools. Stable-curve pools are not read.",
   "blockNumber": "149243278"
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "chain_id",
    "tokens_are_erc20",
    "pools_at_one_block",
    "pool_tokens_match",
    "reference_pools_agree",
    "reference_agrees_with_oracle"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "payloadHash": "0x7060ca49db69ebea756fcd6040083c6ae3e3a511ba76f483eb5988e8e0d79337",
   "nonce": "0xe517ad819d21dda61ceac91da968770eb420e4ba32f9b2c2f43bf30b532c6fff",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:09:30Z",
   "expiresAt": "2026-12-29T18:14:30Z",
   "signature": "0x465c90e9fe7a42e3ffbbfbf588a629d70e4b7a44098e9792a45add5caf5cfc533cfacf70d45f65fc455c944e24b37eb67687e9fc46e326180150c8c0356471ef1c"
  }
 },
 "wallet": {
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/wallet/state",
  "sourceType": "onchain",
  "request": {
   "address": "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
   "tokens": []
  },
  "sources": [
   {
    "name": "Robinhood Chain",
    "type": "onchain",
    "role": "data",
    "locator": "https://robinhoodchain.blockscout.com/address/0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
    "fetchedAt": "2026-12-29T18:09:30.577Z",
    "observedAt": "2026-12-29T18:09:29.000Z",
    "maxAgeSeconds": 120,
    "latencyMs": 95,
    "blockNumber": "149243283",
    "contentHash": null
   }
  ],
  "observedAt": "2026-12-29T18:09:29.000Z",
  "maxAgeSeconds": 120,
  "isStale": false,
  "data": {
   "address": "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
   "accountType": "contract",
   "delegatedTo": null,
   "transactionCount": 1,
   "native": {
    "symbol": "ETH",
    "balance": {
     "decimal": "31946.016078812783955519",
     "units": "31946016078812783955519",
     "decimals": 18
    }
   },
   "tokens": [
    {
     "address": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
     "status": "ok",
     "kind": "erc20",
     "symbol": "USDG",
     "name": "Global Dollar",
     "balance": {
      "decimal": "10.734346",
      "units": "10734346",
      "decimals": 6
     }
    },
    {
     "address": "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
     "status": "ok",
     "kind": "erc20",
     "symbol": "WETH",
     "name": "WETH",
     "balance": {
      "decimal": "0.173283508854206971",
      "units": "173283508854206971",
      "decimals": 18
     }
    }
   ],
   "tokenCoverage": "USDG, WETH, configured Stock Tokens and requested tokens; other holdings are not listed",
   "recentActivity": {
    "fromBlock": "149233284",
    "toBlock": "149243283",
    "count": 0,
    "transactionCount": 0,
    "incoming": 0,
    "outgoing": 0,
    "transfers": []
   },
   "activityCoverage": "Transfers of the tokens above and of every configured token in the latest 10000 blocks, at most 25 listed. Transfers of ETH, other tokens and failed transactions are not included",
   "blockNumber": "149243283",
   "explorerUrl": "https://robinhoodchain.blockscout.com/address/0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73"
  },
  "validation": {
   "status": "passed",
   "checks": [
    "data_schema",
    "chain_id",
    "balances_at_one_block"
   ],
   "warnings": []
  },
  "attestation": {
   "chainId": 4663,
   "signer": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "payloadHash": "0x62cfdc190f3e12b4d26ffd626e7ce57f264004d828af03823ee9d8f1eaec51a7",
   "nonce": "0xdd491e3857ff2d4e6267b5020bfcac1932d3501afc8960e786918fff0f4486bf",
   "paymentTransactionHash": null,
   "paymentAuthorizationNonce": null,
   "issuedAt": "2026-12-29T18:09:30Z",
   "expiresAt": "2026-12-29T18:14:30Z",
   "signature": "0x57bf6354abebfae1775deb4dcc0ac95efecd19160021b5178a4af25c7907326d329e3509ad5fef6507a97330772a6861134edfb7c5ede9a35be0013facfeb1ac1c"
  }
 },
 "receipt": {
  "id": "9cfe8cf2-37ea-4f57-844c-b8abd486e325",
  "endpoint": "/v1/quote",
  "sourceType": "onchain",
  "transport": "rest",
  "payloadHash": "0xe3077c2188de46ffcd62ec5987ed99e6ed4561038857bd0f85e0e7f35274573d",
  "nonce": "0x8c5c3bdcdb39695a731abe7c1f7b8b45363aa9cb8f5c91019d429a52c5a9e28d",
  "signer": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
  "signature": "0x0656a925e9f2846da60a7859342b8c365c1e08349f99dc302e30a60d5168f6927c579e51ed538a8858a0c1d7f57f066c61522e7c6fef9cde5a72bf1d05c8d26b1b",
  "issuedAt": "2026-12-29T18:09:30.000Z",
  "expiresAt": "2026-12-29T18:14:30.000Z",
  "isStale": false,
  "latencyMs": 171,
  "payment": {
   "status": "not_paid"
  },
  "checkpoint": null
 },
 "verify": {
  "signature": {
   "valid": true,
   "expired": false,
   "staleNow": false,
   "recoveredSigner": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "claimedSigner": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "expectedSigner": "0x2BA15f5ed4f63B8f41cA5b2F8e983B044c5bd89C",
   "computedPayloadHash": "0xe3077c2188de46ffcd62ec5987ed99e6ed4561038857bd0f85e0e7f35274573d",
   "checks": {
    "schema": true,
    "payloadHash": true,
    "consistency": true,
    "signature": true,
    "signer": true
   },
   "reason": null
  },
  "standing": {
   "status": "free",
   "reason": "Nobody paid for it, as it says itself. If you paid, this is not the response to your payment",
   "expired": false,
   "stale": false
  },
  "receiptId": "9cfe8cf2-37ea-4f57-844c-b8abd486e325",
  "paymentReceipt": {
   "status": "not_paid"
  },
  "checkpointProof": {
   "status": "not_checkpointed"
  }
 }
};
