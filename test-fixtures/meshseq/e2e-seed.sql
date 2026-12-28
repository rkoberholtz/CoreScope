-- meshseq E2E seed (tests/e2e/test-meshseq-e2e.js), written by make-seed.js:
-- GRP_TXT messages in #meshseq-e2e: plain text, the ringtone and traveler demos,
-- a cut-off sq1 that must stay text, the loop-flag vector, a tune with a message,
-- one with a chord group, Eve's tune again from Nina, and three tunes
-- inside other text (one after a reply prefix, one with a "!" straight after it).
-- Apply after migration: sqlite3 <db> < test-fixtures/meshseq/e2e-seed.sql
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000201,'15006d6573687365712d6532652d31303030323031','e488e3c6f3e5ba90',strftime('%Y-%m-%dT%H:%M:%SZ','now','-110 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Dave: plain text next to the tunes","sender":"Dave"}','#meshseq-e2e',CAST(strftime('%s','now','-110 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000201,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-110 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323031');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000202,'15006d6573687365712d6532652d31303030323032','156f7788a95748c2',strftime('%Y-%m-%dT%H:%M:%SZ','now','-100 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Eve: sq1:#fKAyc7W0pXd1Em&+\"uJPY\"","sender":"Eve"}','#meshseq-e2e',CAST(strftime('%s','now','-100 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000202,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-100 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323032');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000203,'15006d6573687365712d6532652d31303030323033','8cca9a627a90e544',strftime('%Y-%m-%dT%H:%M:%SZ','now','-90 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Frank: sq1:oU@EHa&!YA,BZ;?}jb1QVx)Mv(s)KIa&nuE(SwsIunCu9Ctt@e03iPF)/*R@EHD.UkqUB2;a2i:G[2B.g)D}l_M,B[&txdKOlBXL[dB8B;nBYcF","sender":"Frank"}','#meshseq-e2e',CAST(strftime('%s','now','-90 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000203,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-90 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323033');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000204,'15006d6573687365712d6532652d31303030323034','925760444fd140d9',strftime('%Y-%m-%dT%H:%M:%SZ','now','-80 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Grace: sq1:*t8\"zcpZQh1X81[S.J_o,xURd)c@c#YqemzKyCBA","sender":"Grace"}','#meshseq-e2e',CAST(strftime('%s','now','-80 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000204,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-80 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323034');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000205,'15006d6573687365712d6532652d31303030323035','6fb00bc950837ea3',strftime('%Y-%m-%dT%H:%M:%SZ','now','-70 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Heidi: sq1:Moo5Vqxj00tc8jXj[CIAnBB8A","sender":"Heidi"}','#meshseq-e2e',CAST(strftime('%s','now','-70 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000205,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-70 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323035');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000206,'15006d6573687365712d6532652d31303030323036','46f0c5be400c5774',strftime('%Y-%m-%dT%H:%M:%SZ','now','-60 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Kim: sq1:Mo2vVqxj00tc8jXj[CIAnBB85tT/MC,$9tzPVo,Xefh`|LcgAwkbjL=~x5g","sender":"Kim"}','#meshseq-e2e',CAST(strftime('%s','now','-60 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000206,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-60 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323036');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000207,'15006d6573687365712d6532652d31303030323037','a0133d446292f1e1',strftime('%Y-%m-%dT%H:%M:%SZ','now','-50 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Liam: sq1:*tECM5V/b,RT])pB$PNgvC7F:C]C|?0XbL7XUJaAk\"0Ec7NB~CT/KyN^`hqCU7a\"rPmiL1mBdBA","sender":"Liam"}','#meshseq-e2e',CAST(strftime('%s','now','-50 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000207,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-50 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323037');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000208,'15006d6573687365712d6532652d31303030323038','8ab0125d5b158325',strftime('%Y-%m-%dT%H:%M:%SZ','now','-40 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Nina: sq1:#fKAyc7W0pXd1Em&+\"uJPY\"","sender":"Nina"}','#meshseq-e2e',CAST(strftime('%s','now','-40 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000208,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-40 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323038');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000209,'15006d6573687365712d6532652d31303030323039','d6a832602d9a066d',strftime('%Y-%m-%dT%H:%M:%SZ','now','-30 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Ivan: @Eve listen: sq1:||Y*o44\"%AScOuRJ/h1B(MLXlHh7gA@DLflBVQAot)=uA?]nb|c*iH=j;>RA`,1tdL;LFHx4bXaLs\"gY*T~(|ukZvXKI#_RJRtjgA","sender":"Ivan"}','#meshseq-e2e',CAST(strftime('%s','now','-30 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000209,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-30 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323039');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000210,'15006d6573687365712d6532652d31303030323130','bf2c303d98771406',strftime('%Y-%m-%dT%H:%M:%SZ','now','-20 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Judy: party line sq1:Mo0*tbEG2t^PFAFAiuG\"^cJ^|ygq/pdl~DIACWyC+T5VEA^vAYbL3Lk0/>~ZrChZwUiuxnyqZRml;CH7c/`E^h~CXL_k~DIACWyC+T5VEA}QRtGA&FgAvD<C*B enjoy!","sender":"Judy"}','#meshseq-e2e',CAST(strftime('%s','now','-20 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000210,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-20 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323130');
INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)
  VALUES (-1000211,'15006d6573687365712d6532652d31303030323131','0ae886e5e1fd4e68',strftime('%Y-%m-%dT%H:%M:%SZ','now','-10 seconds'),1,5,0,'{"type":"CHAN","channel":"#meshseq-e2e","decryptionStatus":"decrypted","text":"Mia: tiptoe for you: sq1:*tz*Pt4_[t95rOdF%y</1W:yc0GHbLz{AfIAC\"xdAP.I}ehAC\"xd)DjniLAAi\"?BAACAIAgAdZZFpIj={Exn[t95=&SCeZgt_ElXqCXLb7oAXHEDjnwW0c5FwWG!","sender":"Mia"}','#meshseq-e2e',CAST(strftime('%s','now','-10 seconds') AS INTEGER));
INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)
  VALUES (-1000211,1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now','-10 seconds') AS INTEGER),'[]','15006d6573687365712d6532652d31303030323131');
